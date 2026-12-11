import { Platform } from 'obsidian'
import { useLayoutEffect, useState } from 'react'

import { isInstanceOf } from '../../../utils/dom/window-context'

const MOBILE_KEYBOARD_MIN_INSET_PX = 80
const MOBILE_CHAT_MIN_VIEWPORT_HEIGHT = 160

export const parseCssPixelValue = (value: string): number => {
  const parsed = Number.parseFloat(value)
  return Number.isFinite(parsed) ? parsed : 0
}

export function useMobileKeyboardViewportHeight(
  containerElement: HTMLDivElement | null,
): number | null {
  const [viewportHeight, setViewportHeight] = useState<number | null>(null)

  useLayoutEffect(() => {
    if (!Platform.isMobile) {
      setViewportHeight(null)
      return
    }

    if (!containerElement) {
      setViewportHeight(null)
      return
    }

    const ownerWindow = containerElement.ownerDocument.defaultView ?? window
    const visualViewport = ownerWindow.visualViewport
    if (!visualViewport) {
      setViewportHeight(null)
      return
    }

    // 键盘信号由 Obsidian 发在主窗口上：原生层把高度写进主 document 的
    // --keyboard-height，主窗口的可视区随键盘变矮。手机开启原生界面
    // （1.16+）后，侧边栏运行在独立的 web view 里（body.is-sidebar-web-view），
    // 那里收不到这些信号，所以容器所在窗口和主窗口都要读、都要听；两者是同一个
    // 窗口时就只有一份
    const keyboardWindows = Array.from(new Set([ownerWindow, window]))

    const readKeyboardInset = (keyboardWindow: Window) => {
      const keyboardHeight = parseCssPixelValue(
        keyboardWindow
          .getComputedStyle(keyboardWindow.document.documentElement)
          .getPropertyValue('--keyboard-height'),
      )
      const keyboardViewport = keyboardWindow.visualViewport
      const visualViewportInset = keyboardViewport
        ? keyboardWindow.innerHeight -
          keyboardViewport.height -
          keyboardViewport.offsetTop
        : 0
      return Math.max(0, keyboardHeight, visualViewportInset)
    }

    let animationFrameId: number | null = null

    const publishHeight = () => {
      animationFrameId = null

      const keyboardInset = Math.max(...keyboardWindows.map(readKeyboardInset))

      if (keyboardInset < MOBILE_KEYBOARD_MIN_INSET_PX) {
        setViewportHeight(null)
        return
      }

      const viewportBottom = Math.min(
        visualViewport.offsetTop + visualViewport.height,
        ownerWindow.innerHeight - keyboardInset,
      )
      const nextHeight = Math.floor(
        viewportBottom - containerElement.getBoundingClientRect().top,
      )

      if (nextHeight < MOBILE_CHAT_MIN_VIEWPORT_HEIGHT) {
        setViewportHeight(null)
        return
      }

      setViewportHeight((previous) =>
        previous === nextHeight ? previous : nextHeight,
      )
    }

    const schedulePublish = () => {
      if (animationFrameId !== null) {
        ownerWindow.cancelAnimationFrame(animationFrameId)
      }
      animationFrameId = ownerWindow.requestAnimationFrame(publishHeight)
    }

    schedulePublish()

    const windowEvents = [
      'resize',
      'orientationchange',
      'focusin',
      'focusout',
      // Obsidian 移动端在键盘起落时派发的事件
      'keyboardWillShow',
      'keyboardWillHide',
    ]
    const rootObservers = keyboardWindows.map((keyboardWindow) => {
      keyboardWindow.visualViewport?.addEventListener('resize', schedulePublish)
      keyboardWindow.visualViewport?.addEventListener('scroll', schedulePublish)
      for (const eventName of windowEvents) {
        keyboardWindow.addEventListener(eventName, schedulePublish)
      }
      const rootObserver = new MutationObserver(schedulePublish)
      rootObserver.observe(keyboardWindow.document.documentElement, {
        attributeFilter: ['style'],
        attributes: true,
      })
      return rootObserver
    })

    return () => {
      rootObservers.forEach((rootObserver) => rootObserver.disconnect())
      for (const keyboardWindow of keyboardWindows) {
        keyboardWindow.visualViewport?.removeEventListener(
          'resize',
          schedulePublish,
        )
        keyboardWindow.visualViewport?.removeEventListener(
          'scroll',
          schedulePublish,
        )
        for (const eventName of windowEvents) {
          keyboardWindow.removeEventListener(eventName, schedulePublish)
        }
      }
      if (animationFrameId !== null) {
        ownerWindow.cancelAnimationFrame(animationFrameId)
      }
    }
  }, [containerElement])

  return viewportHeight
}

export function useMobileChatViewContentClass(
  containerElement: HTMLDivElement | null,
  keyboardManaged: boolean,
): void {
  useLayoutEffect(() => {
    if (!Platform.isMobile) return

    const viewContent = containerElement?.closest('.view-content')
    if (!isInstanceOf(viewContent, HTMLElement)) return

    viewContent.classList.add('yolo-chat-view-content')
    return () => {
      viewContent.classList.remove(
        'yolo-chat-view-content',
        'yolo-chat-view-content--keyboard-managed',
      )
    }
  }, [containerElement])

  useLayoutEffect(() => {
    if (!Platform.isMobile) return

    const viewContent = containerElement?.closest('.view-content')
    if (!isInstanceOf(viewContent, HTMLElement)) return

    viewContent.classList.toggle(
      'yolo-chat-view-content--keyboard-managed',
      keyboardManaged,
    )

    return () => {
      viewContent.classList.remove('yolo-chat-view-content--keyboard-managed')
    }
  }, [containerElement, keyboardManaged])
}
