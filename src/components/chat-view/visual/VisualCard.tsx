import { memo, useEffect, useRef, useState } from 'react'

import { useLanguage } from '../../../contexts/language-context'
import type {
  VisualFrameMessage,
  VisualHostMessage,
  VisualSandboxTheme,
} from '../../../core/runtime-components/contracts'
import { acquireRuntimeComponent } from '../../../core/runtime-components/runtimeComponentAccess'
import { getNodeWindow } from '../../../utils/dom/window-context'

import { readVisualTheme } from './visualTheme'

// Generous enough for a tall explainer, small enough that a runaway layout
// cannot push the rest of the conversation out of reach.
const MAX_FRAME_HEIGHT = 6000

type FrameState =
  | Readonly<{ kind: 'loading' }>
  | Readonly<{ kind: 'ready'; srcdoc: string; theme: VisualSandboxTheme }>
  | Readonly<{ kind: 'failed'; message: string }>

/**
 * One `yolo-visual` block: the model's HTML fragment running in a sandboxed
 * frame (opaque origin, no network) built by the `visual-engine` runtime
 * component. The frame appears only once the reply is complete; until then,
 * and when the block never closed, the card says so instead.
 */
function VisualCard({
  source,
  closed,
  isGenerating,
}: {
  source: string
  closed: boolean
  isGenerating: boolean
}) {
  const { t } = useLanguage()
  const containerRef = useRef<HTMLDivElement>(null)
  const frameRef = useRef<HTMLIFrameElement>(null)
  const [frame, setFrame] = useState<FrameState>({ kind: 'loading' })
  const [height, setHeight] = useState<number | null>(null)
  const [scheme, setScheme] = useState<VisualSandboxTheme['scheme']>('light')
  const renderable = !isGenerating && closed

  useEffect(() => {
    if (!renderable) return
    let cancelled = false
    setFrame({ kind: 'loading' })
    setHeight(null)
    void (async () => {
      try {
        const lease = await acquireRuntimeComponent('visual-engine')
        try {
          const container = containerRef.current
          if (cancelled || !container) return
          const theme = readVisualTheme(container)
          setScheme(theme.scheme)
          setFrame({
            kind: 'ready',
            srcdoc: lease.api.buildDocument(source, theme),
            theme,
          })
        } finally {
          lease.release()
        }
      } catch (error) {
        if (cancelled) return
        setFrame({
          kind: 'failed',
          message: error instanceof Error ? error.message : String(error),
        })
      }
    })()
    return () => {
      cancelled = true
    }
  }, [renderable, source])

  // The frame reports its content height to the window it lives in. Moving the
  // chat into a popout reloads the frame in another window, so the listener
  // follows the frame on every load.
  useEffect(() => {
    const element = frameRef.current
    if (frame.kind !== 'ready' || !element) return
    let boundWindow: Window | null = null
    const onMessage = (event: MessageEvent) => {
      if (event.source !== element.contentWindow) return
      const data = event.data as Partial<VisualFrameMessage> | null
      if (
        data?.source !== 'yolo-visual' ||
        data.type !== 'height' ||
        typeof data.height !== 'number' ||
        !Number.isFinite(data.height)
      ) {
        return
      }
      setHeight(Math.min(MAX_FRAME_HEIGHT, Math.max(0, data.height)))
    }
    const bind = () => {
      const win = getNodeWindow(element)
      if (win === boundWindow) return
      boundWindow?.removeEventListener('message', onMessage)
      win.addEventListener('message', onMessage)
      boundWindow = win
    }
    bind()
    element.addEventListener('load', bind)
    return () => {
      element.removeEventListener('load', bind)
      boundWindow?.removeEventListener('message', onMessage)
    }
  }, [frame])

  // The frame mirrors the styles of the window it sits in. Obsidian restyles a
  // window through the classes and inline variables on its root and body or
  // the style sheets in its head, and reaches a popout only after the main
  // window's `css-change` has fired — so the card watches its own document.
  // Changes are read once per frame, and a theme equal to the one the frame
  // already shows is not sent again.
  useEffect(() => {
    const element = frameRef.current
    const container = containerRef.current
    if (frame.kind !== 'ready' || !element || !container) return
    let shown = JSON.stringify(frame.theme)
    let loaded = false
    let observer: MutationObserver | null = null
    let pending: { win: Window; id: number } | null = null

    const sync = () => {
      pending = null
      const target = element.contentWindow
      if (!loaded || !target) return
      const theme = readVisualTheme(container)
      const key = JSON.stringify(theme)
      if (key === shown) return
      shown = key
      setScheme(theme.scheme)
      const message: VisualHostMessage = {
        source: 'yolo-visual-host',
        type: 'theme',
        theme,
      }
      target.postMessage(message, '*')
    }
    const schedule = () => {
      if (pending !== null) return
      const win = getNodeWindow(container)
      pending = { win, id: win.requestAnimationFrame(sync) }
    }
    const observe = () => {
      observer?.disconnect()
      const doc = container.ownerDocument
      observer = new (getNodeWindow(container).MutationObserver)(schedule)
      observer.observe(doc.documentElement, { attributes: true })
      observer.observe(doc.body, { attributes: true })
      observer.observe(doc.head, {
        childList: true,
        subtree: true,
        characterData: true,
      })
    }
    // Every load, first or after the chat moved to another window, starts
    // from the document the frame was built with.
    const onLoad = () => {
      loaded = true
      shown = JSON.stringify(frame.theme)
      observe()
      schedule()
    }

    observe()
    element.addEventListener('load', onLoad)
    return () => {
      element.removeEventListener('load', onLoad)
      observer?.disconnect()
      pending?.win.cancelAnimationFrame(pending.id)
    }
  }, [frame])

  const status = isGenerating
    ? t('chat.visual.waiting', 'The visual appears when the reply is complete')
    : !closed
      ? t('chat.visual.incomplete', 'This visual was not finished')
      : frame.kind === 'loading'
        ? t('chat.visual.loading', 'Preparing the visual…')
        : frame.kind === 'failed'
          ? t('chat.visual.failed', 'The visual could not be shown')
          : null

  return (
    <div ref={containerRef} className="yolo-visual-card">
      {frame.kind === 'ready' && renderable ? (
        <iframe
          ref={frameRef}
          className="yolo-visual-frame"
          sandbox="allow-scripts"
          srcDoc={frame.srcdoc}
          title={t('chat.visual.frameTitle', 'Interactive visual')}
          style={{
            // The frame's own document declares this scheme; matching it on
            // the element keeps Chrome from painting an opaque backdrop.
            colorScheme: scheme,
            ...(height !== null ? { height } : {}),
          }}
        />
      ) : (
        <div className="yolo-visual-status">
          <div>{status}</div>
          {frame.kind === 'failed' && renderable && (
            <div className="yolo-visual-status-detail">{frame.message}</div>
          )}
          {!isGenerating && (!closed || frame.kind === 'failed') && (
            <details className="yolo-visual-source">
              <summary>{t('chat.visual.viewSource', 'View source')}</summary>
              <pre>
                <code>{source}</code>
              </pre>
            </details>
          )}
        </div>
      )}
    </div>
  )
}

export default memo(VisualCard)
