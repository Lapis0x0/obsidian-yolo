import { EditorView } from '@codemirror/view'
import { Editor, Notice } from 'obsidian'
import React from 'react'
import { Root, createRoot } from 'react-dom/client'

import { ChatView } from '../../../ChatView'
import { AppProvider } from '../../../contexts/app-context'
import { ChatViewProvider } from '../../../contexts/chat-view-context'
import { LanguageProvider } from '../../../contexts/language-context'
import { McpProvider } from '../../../contexts/mcp-context'
import { PluginProvider } from '../../../contexts/plugin-context'
import { SettingsProvider } from '../../../contexts/settings-context'
import type { QuickAskAnchor } from '../../../features/editor/quick-ask/quickAsk.anchor'
import type {
  QuickAskLaunchMode,
  QuickAskSelectionScope,
} from '../../../features/editor/quick-ask/quickAsk.types'
import type YoloPlugin from '../../../main'
import type { Mentionable } from '../../../types/mentionable'
import {
  clearDynamicStyleClass,
  updateDynamicStyleClass,
} from '../../../utils/dom/dynamicStyleManager'
import { getNodeWindow } from '../../../utils/dom/window-context'
import type { MessageInputCoreRef } from '../../chat-view/chat-input/MessageInputCore'

import { QuickAskErrorBoundary } from './QuickAskErrorBoundary'
import { type QuickAskActiveGeneration, QuickAskPanel } from './QuickAskPanel'

/**
 * Capabilities discriminated union.
 *
 * When edit=true, editor and view must be provided.
 * When edit=false, editor and view must be null (PDF path).
 * TypeScript enforces this at the call site.
 */
export type QuickAskCapabilities =
  | { edit: true; editor: Editor; view: EditorView }
  | { edit: false; editor: null; view: null }

type QuickAskOverlayOptions = {
  plugin: YoloPlugin
  anchor: QuickAskAnchor
  capabilities: QuickAskCapabilities
  contextText: string
  fileTitle: string
  sourceFilePath?: string
  /**
   * Extra context from whoever opened the panel, injected after the editor
   * snapshot — see QuickAskShowOptions.getSurfaceContext.
   */
  getSurfaceContext?: () => string | Promise<string>
  initialPrompt?: string
  initialMentionables?: Mentionable[]
  initialMode?: QuickAskLaunchMode
  initialInput?: string
  selectionScope?: QuickAskSelectionScope
  isRewriteEntry?: boolean
  autoSend?: boolean
  initialAssistantId?: string
  onClose: () => void
}

export class QuickAskOverlay {
  private static overlayRoot: HTMLElement | null = null
  private static currentInstance: QuickAskOverlay | null = null

  private root: Root | null = null
  private overlayContainer: HTMLDivElement | null = null
  private popoverPortalHost: HTMLDivElement | null = null
  private cleanupListeners: (() => void) | null = null
  private cleanupCallbacks: (() => void)[] = []
  private overlayHost: HTMLElement | null = null
  private rafId: number | null = null
  private resizeObserver: ResizeObserver | null = null
  private isClosing = false
  private closeAnimationTimeout: number | null = null
  private dockAnimationTimeout: number | null = null
  private containerRef: React.RefObject<HTMLDivElement> =
    React.createRef<HTMLDivElement>()
  private messageInputRef: React.RefObject<MessageInputCoreRef> =
    React.createRef<MessageInputCoreRef>()
  private activeGenerationRef: React.MutableRefObject<QuickAskActiveGeneration | null> =
    { current: null }
  private hasBlockingOverlay = false
  private hasUserDragged = false
  private isDockedTopRight = false
  // Drag state - when set, use fixed position instead of anchor-based
  private dragPosition: { x: number; y: number } | null = null
  // Resize state - when set, override panel size
  private resizeSize: { width: number; height: number } | null = null
  /**
   * Width chosen by the first anchored placement, kept for later ones.
   *
   * The anchor's content column is measured in screen pixels, so on a surface
   * that scales its content — a zoomed board — recomputing it would resize the
   * panel every time the anchor moves. Following an anchor is about where the
   * panel is, not how big it is.
   */
  private anchoredWidth: number | null = null
  // pos is only meaningful for CM-based anchors (ViewPlugin route)
  private pos: number | null = null
  /**
   * The window the overlay is actually mounted in. Resolved from the anchor at
   * mount time: in a popout every timer, observer and listener has to come
   * from that window — the main window's `requestAnimationFrame` is throttled
   * while it is hidden, which would freeze a panel the user is looking at.
   */
  private hostWindow: Window & typeof globalThis = window

  constructor(private readonly options: QuickAskOverlayOptions) {}

  mount(pos?: number): void {
    // One panel at a time, whoever opened it. `closeCurrentWithAnimation` and
    // `focusCurrentInput` address *the* panel, and the shared overlay root
    // belongs to one host element — a second live overlay would leave both
    // pointing at the wrong one. Closing goes through the previous owner's
    // own callback so its bookkeeping unwinds with it.
    const previous = QuickAskOverlay.currentInstance
    if (previous && previous !== this) {
      // A panel already mid-fade would otherwise run its owner's close a
      // fifth of a second from now — after this one has taken the focus.
      if (previous.closeAnimationTimeout !== null) {
        previous.hostWindow.clearTimeout(previous.closeAnimationTimeout)
        previous.closeAnimationTimeout = null
      }
      previous.options.onClose()
    }

    this.pos = pos ?? 0
    QuickAskOverlay.currentInstance = this
    this.mountOverlay()
    this.setupGlobalListeners()
    this.schedulePositionUpdate()
  }

  /**
   * Teardown for when the surface under the panel goes away — another note
   * opened in the same tab, the tab closed — rather than the user closing it.
   * The run outlives the panel, so say where its reply will be.
   */
  destroyWithHost(): void {
    if (this.activeGenerationRef.current && !this.isClosing) {
      new Notice(
        this.options.plugin.t(
          'quickAsk.closedWhileGenerating',
          'Quick Ask closed with its note. The reply will be saved to chat history.',
        ),
      )
    }
    this.destroy()
  }

  destroy(): void {
    // Clear current instance reference
    if (QuickAskOverlay.currentInstance === this) {
      QuickAskOverlay.currentInstance = null
    }

    if (this.closeAnimationTimeout !== null) {
      this.hostWindow.clearTimeout(this.closeAnimationTimeout)
      this.closeAnimationTimeout = null
    }

    if (this.dockAnimationTimeout !== null) {
      this.hostWindow.clearTimeout(this.dockAnimationTimeout)
      this.dockAnimationTimeout = null
    }

    if (this.cleanupListeners) {
      this.cleanupListeners()
      this.cleanupListeners = null
    }
    for (const cleanup of this.cleanupCallbacks) {
      try {
        cleanup()
      } catch {
        // ignore cleanup errors
      }
    }
    this.cleanupCallbacks = []

    if (this.rafId !== null) {
      this.hostWindow.cancelAnimationFrame(this.rafId)
      this.rafId = null
    }

    this.resizeObserver?.disconnect()
    this.resizeObserver = null

    this.root?.unmount()
    this.root = null
    if (this.overlayContainer?.parentNode) {
      this.overlayContainer.parentNode.removeChild(this.overlayContainer)
    }
    if (this.overlayContainer) {
      clearDynamicStyleClass(this.overlayContainer)
    }
    this.overlayContainer = null
    if (this.popoverPortalHost?.parentNode) {
      this.popoverPortalHost.parentNode.removeChild(this.popoverPortalHost)
    }
    this.popoverPortalHost = null
    const overlayRoot = QuickAskOverlay.overlayRoot
    if (overlayRoot && overlayRoot.childElementCount === 0) {
      const host = overlayRoot.parentElement
      overlayRoot.remove()
      QuickAskOverlay.overlayRoot = null
      host?.classList.remove('yolo-quick-ask-overlay-host')
    }
    this.pos = null
  }

  private static getOverlayRoot(host: HTMLElement): HTMLElement {
    if (
      QuickAskOverlay.overlayRoot &&
      QuickAskOverlay.overlayRoot.parentElement !== host
    ) {
      QuickAskOverlay.overlayRoot.parentElement?.classList.remove(
        'yolo-quick-ask-overlay-host',
      )
      QuickAskOverlay.overlayRoot.remove()
      QuickAskOverlay.overlayRoot = null
    }

    if (QuickAskOverlay.overlayRoot) return QuickAskOverlay.overlayRoot

    const root = host.ownerDocument.createElement('div')
    root.className = 'yolo-quick-ask-overlay-root'
    host.appendChild(root)
    host.classList.add('yolo-quick-ask-overlay-host')
    QuickAskOverlay.overlayRoot = root
    return root
  }

  // Static method: trigger close animation from outside
  static closeCurrentWithAnimation(): boolean {
    if (QuickAskOverlay.currentInstance) {
      QuickAskOverlay.currentInstance.closeWithAnimation()
      return true
    }
    return false
  }

  static focusCurrentInput(): boolean {
    const instance = QuickAskOverlay.currentInstance
    if (!instance || instance.isClosing) return false

    if (instance.messageInputRef.current) {
      instance.messageInputRef.current.focus()
    } else {
      instance.hostWindow.requestAnimationFrame(() => {
        instance.messageInputRef.current?.focus()
      })
    }
    return true
  }

  private closeWithAnimation = () => {
    if (this.isClosing) return
    this.isClosing = true
    this.hasBlockingOverlay = false

    // Add closing animation class
    if (this.overlayContainer) {
      this.overlayContainer.classList.add('closing')
    }
    // Popovers (model/mode/reasoning/assistant/continue-preset menus) are
    // portaled to popoverPortalHost, outside overlayContainer's subtree, so
    // they don't inherit its fade-out — mirror the class here so an open
    // menu fades in lockstep instead of hanging static until the hard
    // unmount below.
    if (this.popoverPortalHost) {
      this.popoverPortalHost.classList.add('closing')
    }

    // Wait for animation to complete before actually closing
    this.closeAnimationTimeout = this.hostWindow.setTimeout(() => {
      this.closeAnimationTimeout = null
      this.options.onClose()
    }, 200) // Match CSS animation duration
  }

  private mountOverlay() {
    const overlayHost = this.options.anchor.hostEl
    this.overlayHost = overlayHost
    this.hostWindow = getNodeWindow(overlayHost)

    const overlayRoot = QuickAskOverlay.getOverlayRoot(overlayHost)
    const overlayContainer = overlayHost.ownerDocument.createElement('div')
    overlayContainer.className = 'yolo-quick-ask-overlay'
    overlayRoot.appendChild(overlayContainer)
    this.overlayContainer = overlayContainer

    // Dedicated Portal target for the panel's Radix popovers. Kept as an
    // independent sibling of overlayContainer rather than nested inside it:
    // overlayContainer's fade-in keyframe has a `forwards` fill, so it
    // carries a permanent non-none `transform` at rest — and any ancestor
    // with a transform becomes the containing block for `position: fixed`
    // descendants, which would silently break Floating UI's viewport-relative
    // popover positioning. Its own opacity-only closing animation (toggled
    // alongside overlayContainer's in closeWithAnimation) keeps it visually
    // in sync without touching transform.
    const popoverPortalHost = overlayHost.ownerDocument.createElement('div')
    popoverPortalHost.className = 'yolo-quick-ask-popover-portal'
    overlayRoot.appendChild(popoverPortalHost)
    this.popoverPortalHost = popoverPortalHost

    const { capabilities } = this.options

    this.root = createRoot(overlayContainer)
    this.root.render(
      <ChatViewProvider chatView={this.options.plugin as unknown as ChatView}>
        <PluginProvider plugin={this.options.plugin}>
          <SettingsProvider
            settings={this.options.plugin.settings}
            setSettings={(newSettings) =>
              this.options.plugin.setSettings(newSettings)
            }
            addSettingsChangeListener={(listener) =>
              this.options.plugin.addSettingsChangeListener(listener)
            }
          >
            <LanguageProvider>
              <QuickAskErrorBoundary
                containerRef={this.containerRef}
                onClose={this.closeWithAnimation}
                onRenderError={this.handleRenderError}
              >
                <AppProvider app={this.options.plugin.app}>
                  <McpProvider
                    getMcpManager={() => this.options.plugin.getMcpManager()}
                  >
                    {capabilities.edit ? (
                      <QuickAskPanel
                        plugin={this.options.plugin}
                        capabilities={{ edit: true }}
                        editor={capabilities.editor}
                        view={capabilities.view}
                        contextText={this.options.contextText}
                        fileTitle={this.options.fileTitle}
                        sourceFilePath={this.options.sourceFilePath}
                        getSurfaceContext={this.options.getSurfaceContext}
                        initialPrompt={this.options.initialPrompt}
                        initialMentionables={this.options.initialMentionables}
                        initialMode={this.options.initialMode}
                        initialInput={this.options.initialInput}
                        selectionScope={this.options.selectionScope}
                        isRewriteEntry={this.options.isRewriteEntry}
                        autoSend={this.options.autoSend}
                        initialAssistantId={this.options.initialAssistantId}
                        onClose={this.closeWithAnimation}
                        messageInputRef={this.messageInputRef}
                        containerRef={this.containerRef}
                        onOverlayStateChange={this.handleOverlayStateChange}
                        activeGenerationRef={this.activeGenerationRef}
                        onDragOffset={this.handleDragOffset}
                        onResize={this.handleResize}
                        onDockToTopRight={this.handleDockToTopRight}
                        popoverPortalHost={popoverPortalHost}
                      />
                    ) : (
                      <QuickAskPanel
                        plugin={this.options.plugin}
                        capabilities={{ edit: false }}
                        editor={null}
                        view={null}
                        contextText={this.options.contextText}
                        fileTitle={this.options.fileTitle}
                        sourceFilePath={this.options.sourceFilePath}
                        getSurfaceContext={this.options.getSurfaceContext}
                        initialPrompt={this.options.initialPrompt}
                        initialMentionables={this.options.initialMentionables}
                        initialMode={this.options.initialMode}
                        initialInput={this.options.initialInput}
                        autoSend={this.options.autoSend}
                        initialAssistantId={this.options.initialAssistantId}
                        onClose={this.closeWithAnimation}
                        messageInputRef={this.messageInputRef}
                        containerRef={this.containerRef}
                        onOverlayStateChange={this.handleOverlayStateChange}
                        activeGenerationRef={this.activeGenerationRef}
                        onDragOffset={this.handleDragOffset}
                        onResize={this.handleResize}
                        onDockToTopRight={this.handleDockToTopRight}
                        popoverPortalHost={popoverPortalHost}
                      />
                    )}
                  </McpProvider>
                </AppProvider>
              </QuickAskErrorBoundary>
            </LanguageProvider>
          </SettingsProvider>
        </PluginProvider>
      </ChatViewProvider>,
    )

    // The anchor's own window, not the global one: an overlay mounted in a
    // popout is scrolled and resized by that window's events, and the main
    // window's never fire for it.
    const hostWindow = getNodeWindow(overlayHost)

    const handleScroll = () => this.schedulePositionUpdate()
    hostWindow.addEventListener('scroll', handleScroll, true)
    this.cleanupCallbacks.push(() =>
      hostWindow.removeEventListener('scroll', handleScroll, true),
    )

    const handleResize = () => this.schedulePositionUpdate()
    hostWindow.addEventListener('resize', handleResize)
    this.cleanupCallbacks.push(() =>
      hostWindow.removeEventListener('resize', handleResize),
    )

    // An anchor that moves without scrolling says so itself — a board pans by
    // transform, which fires neither scroll nor resize.
    const unsubscribeAnchor = this.options.anchor.subscribe?.(this.reanchor)
    if (unsubscribeAnchor) {
      this.cleanupCallbacks.push(unsubscribeAnchor)
    }

    const scrollEl = this.options.anchor.scrollEl
    if (scrollEl) {
      scrollEl.addEventListener('scroll', handleScroll)
      this.cleanupCallbacks.push(() =>
        scrollEl.removeEventListener('scroll', handleScroll),
      )
    }

    this.resizeObserver = new hostWindow.ResizeObserver(() =>
      this.schedulePositionUpdate(),
    )
    if (scrollEl) this.resizeObserver.observe(scrollEl)
  }

  private getMinimumTopOffset(margin: number): number {
    return margin
  }

  private getPanelHeight(): number | null {
    const rect = this.containerRef.current?.getBoundingClientRect()
    if (!rect || !Number.isFinite(rect.height)) return null
    if (rect.height <= 0) return null
    return rect.height
  }

  private setupGlobalListeners() {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      if (this.hasBlockingOverlay) {
        return
      }
      event.preventDefault()
      event.stopPropagation()
      // The first Escape only stops a reply in progress; the next one closes.
      const activeGeneration = this.activeGenerationRef.current
      if (activeGeneration) {
        activeGeneration.abort()
        return
      }
      this.closeWithAnimation()
    }

    const hostWindow = this.hostWindow
    hostWindow.addEventListener('keydown', handleKeyDown, true)
    this.cleanupListeners = () => {
      hostWindow.removeEventListener('keydown', handleKeyDown, true)
      this.cleanupListeners = null
    }
  }

  /**
   * Re-place the panel against an anchor that has physically moved.
   *
   * The first anchored placement locks itself into `dragPosition` so that
   * later content growth and document edits stop pulling the panel around;
   * an anchor moving under it is the one case where that lock has to be
   * re-taken. A panel the user has dragged or docked has left the anchor
   * behind for good and stays where it was put.
   */
  private reanchor = () => {
    if (this.hasUserDragged || this.isDockedTopRight) return
    this.dragPosition = null
    this.schedulePositionUpdate()
  }

  private schedulePositionUpdate() {
    if (this.rafId !== null) return
    this.rafId = this.hostWindow.requestAnimationFrame(() => {
      this.rafId = null
      this.updateOverlayPosition()
    })
  }

  updatePosition(
    pos?: number,
    selectionAnchor?: { from: number; to: number } | null,
  ): void {
    if (typeof pos === 'number') {
      this.pos = pos
    }
    // selectionAnchor updates are handled by the CM ViewPlugin via the anchor;
    // PDF anchors capture the range at construction time and don't need updates.
    void selectionAnchor

    // Opening position is anchored once. After the panel becomes an
    // independent floating window, document edits should no longer pull it
    // around by the trigger line or selection.
    if (this.dragPosition || this.isDockedTopRight) {
      return
    }

    this.schedulePositionUpdate()
  }

  private updateOverlayPosition() {
    if (!this.overlayContainer || this.pos === null) return

    if (this.isDockedTopRight && !this.hasUserDragged) {
      this.dockToTopRight()
      return
    }

    // If panel has been dragged, use drag position instead
    if (this.dragPosition) {
      this.updateDragPosition()
      return
    }

    const anchor = this.options.anchor
    const selectionRects = anchor.getSelectionRects()
    const anchorRect = selectionRects?.endRect ?? anchor.getAnchorRect()
    if (!anchorRect) {
      return
    }

    const hostRect =
      this.overlayHost?.getBoundingClientRect() ??
      this.hostWindow.document.body.getBoundingClientRect()

    const viewportWidth = hostRect.width
    const margin = 12
    const offsetY = 6

    const contentBounds = anchor.getContentBounds()
    const editorContentWidth = contentBounds.width
    const maxPanelWidth =
      this.resizeSize?.width ??
      this.anchoredWidth ??
      Math.max(120, Math.min(editorContentWidth, viewportWidth - margin * 2))
    this.anchoredWidth = maxPanelWidth

    const contentLeft = contentBounds.left - hostRect.left
    const contentRight = contentLeft + editorContentWidth
    const panelHeight = this.resizeSize?.height ?? this.getPanelHeight()

    let left = anchorRect.left - hostRect.left
    left = Math.min(left, contentRight - maxPanelWidth)
    left = Math.max(left, contentLeft)
    left = Math.min(left, viewportWidth - margin - maxPanelWidth)
    left = Math.max(left, margin)

    const minTop = this.getMinimumTopOffset(margin)
    const preferredBelowTop = anchorRect.bottom - hostRect.top + offsetY
    const preferredAboveTop =
      (selectionRects?.startRect.top ?? anchorRect.top) -
      hostRect.top -
      offsetY -
      (panelHeight ?? 0)

    const resolvedLeft = Math.round(left)

    if (panelHeight === null && !this.resizeSize) {
      updateDynamicStyleClass(
        this.overlayContainer,
        'yolo-quick-ask-overlay-pos',
        {
          width: maxPanelWidth,
          left: resolvedLeft,
          top: Math.max(minTop, Math.round(preferredBelowTop)),
        },
      )
      this.schedulePositionUpdate()
      return
    }

    let top = preferredBelowTop
    if (panelHeight !== null) {
      const maxTop = Math.max(minTop, hostRect.height - margin - panelHeight)
      const fitsBelow =
        preferredBelowTop + panelHeight <= hostRect.height - margin
      const fitsAbove = preferredAboveTop >= minTop

      if (!fitsBelow && fitsAbove) {
        top = preferredAboveTop
      } else if (!fitsBelow) {
        top = Math.min(maxTop, Math.max(minTop, preferredBelowTop))
      }
    }

    const resolvedTop = Math.max(minTop, Math.round(top))

    // Lock the initial anchored placement into the floating window's own
    // geometry state so later content growth only affects inner scrolling.
    this.dragPosition = {
      x: hostRect.left + resolvedLeft,
      y: hostRect.top + resolvedTop,
    }

    updateDynamicStyleClass(
      this.overlayContainer,
      'yolo-quick-ask-overlay-pos',
      {
        width: maxPanelWidth,
        left: resolvedLeft,
        top: resolvedTop,
      },
    )
  }

  private handleOverlayStateChange = (isActive: boolean) => {
    this.hasBlockingOverlay = isActive
  }

  private handleRenderError = () => {
    // A menu that was open went down with the panel and can no longer report
    // itself closed, which would leave Escape blocked.
    this.hasBlockingOverlay = false
  }

  private handleDockToTopRight = () => {
    if (this.hasUserDragged) return
    this.isDockedTopRight = true
    this.dockToTopRight()
  }

  private handleDragOffset = (x: number, y: number) => {
    this.hasUserDragged = true
    this.isDockedTopRight = false
    this.dragPosition = { x, y }
    // 通过 rAF 节流;mousemove 在高刷屏可达 120Hz+,直接同步 updateDragPosition
    // 会让每次都做 4 次 getBoundingClientRect + getComputedStyle + querySelector,
    // 拖拽明显发卡。schedulePositionUpdate 会自动路由回 updateDragPosition。
    this.schedulePositionUpdate()
  }

  private handleResize = (width: number, height: number) => {
    this.resizeSize = { width, height }
    this.schedulePositionUpdate()
  }

  private updateDragPosition() {
    if (!this.overlayContainer || !this.dragPosition) return

    const margin = 12
    const hostRect =
      this.overlayHost?.getBoundingClientRect() ??
      this.hostWindow.document.body.getBoundingClientRect()

    // Panel rect 一次读两个维度,避免对同一元素两次 getBoundingClientRect。
    const panelRect = this.containerRef.current?.getBoundingClientRect() ?? null
    const measuredWidth =
      panelRect && Number.isFinite(panelRect.width) && panelRect.width > 0
        ? panelRect.width
        : null
    const measuredHeight =
      panelRect && Number.isFinite(panelRect.height) && panelRect.height > 0
        ? panelRect.height
        : null

    // Content width fallback — only needed when user hasn't resized and panel
    // width isn't measured yet. Lazily evaluated to avoid unnecessary DOM reads.
    const computeContentWidth = () => {
      const bounds = this.options.anchor.getContentBounds()
      return bounds.width
    }

    const panelWidth =
      this.resizeSize?.width ??
      measuredWidth ??
      Math.max(
        120,
        Math.min(computeContentWidth(), hostRect.width - margin * 2),
      )

    const panelHeight = this.resizeSize?.height
    const minTop = this.getMinimumTopOffset(margin)
    const minLeft = margin
    const maxLeft = Math.max(minLeft, hostRect.width - margin - panelWidth)
    const effectiveHeight = panelHeight ?? measuredHeight ?? 0
    const maxTop = Math.max(minTop, hostRect.height - margin - effectiveHeight)
    const nextLeft = Math.min(
      maxLeft,
      Math.max(minLeft, Math.round(this.dragPosition.x - hostRect.left)),
    )
    const nextTop = Math.min(
      maxTop,
      Math.max(minTop, Math.round(this.dragPosition.y - hostRect.top)),
    )

    updateDynamicStyleClass(
      this.overlayContainer,
      'yolo-quick-ask-overlay-pos',
      {
        width: panelWidth,
        ...(panelHeight ? { height: panelHeight } : {}),
        left: nextLeft,
        top: nextTop,
      },
    )
  }

  private dockToTopRight() {
    if (!this.overlayContainer) return

    this.startDockAnimation()

    const hostRect =
      this.overlayHost?.getBoundingClientRect() ??
      this.hostWindow.document.body.getBoundingClientRect()
    const dockRect = this.options.anchor.getDockReferenceRect()

    const measuredWidth = this.getPanelWidth()

    const contentBounds = this.options.anchor.getContentBounds()
    const editorContentWidth = contentBounds.width

    const viewportWidth = hostRect.width
    const margin = 12

    const panelWidth =
      this.resizeSize?.width ??
      measuredWidth ??
      Math.max(120, Math.min(editorContentWidth, viewportWidth - margin * 2))

    const left = Math.min(
      dockRect.right - margin - panelWidth,
      hostRect.right - margin - panelWidth,
    )
    const top = Math.max(
      hostRect.top + this.getMinimumTopOffset(margin),
      dockRect.top + margin,
    )

    this.dragPosition = { x: left, y: top }
    this.updateDragPosition()
  }

  private startDockAnimation() {
    if (!this.overlayContainer) return
    this.overlayContainer.classList.add('yolo-quick-ask-overlay--docking')

    if (this.dockAnimationTimeout !== null) {
      this.hostWindow.clearTimeout(this.dockAnimationTimeout)
    }

    this.dockAnimationTimeout = this.hostWindow.setTimeout(() => {
      this.dockAnimationTimeout = null
      this.overlayContainer?.classList.remove('yolo-quick-ask-overlay--docking')
    }, 220)
  }

  private getPanelWidth(): number | null {
    const rect = this.containerRef.current?.getBoundingClientRect()
    if (!rect || !Number.isFinite(rect.width)) return null
    if (rect.width <= 0) return null
    return rect.width
  }
}
