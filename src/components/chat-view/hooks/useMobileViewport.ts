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

    let animationFrameId: number | null = null

    const publishHeight = () => {
      animationFrameId = null

      const rootElement = containerElement.ownerDocument.documentElement
      const rootStyle = ownerWindow.getComputedStyle(rootElement)
      // 用布局视口的高度，和 getBoundingClientRect 同一坐标系。不能用 innerHeight：
      // iOS 上它是未被遮挡的高度，可能已经扣过键盘，再减键盘高度就扣重了
      const layoutHeight = rootElement.clientHeight
      const keyboardHeight = parseCssPixelValue(
        rootStyle.getPropertyValue('--keyboard-height'),
      )
      const visualViewportInset = Math.max(
        0,
        layoutHeight - visualViewport.height - visualViewport.offsetTop,
      )
      const keyboardInset = Math.max(keyboardHeight, visualViewportInset)

      if (keyboardInset < MOBILE_KEYBOARD_MIN_INSET_PX) {
        setViewportHeight(null)
        return
      }

      const viewportBottom = Math.min(
        visualViewport.offsetTop + visualViewport.height,
        layoutHeight - keyboardInset,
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

    visualViewport.addEventListener('resize', schedulePublish)
    visualViewport.addEventListener('scroll', schedulePublish)
    ownerWindow.addEventListener('resize', schedulePublish)
    ownerWindow.addEventListener('orientationchange', schedulePublish)
    ownerWindow.addEventListener('focusin', schedulePublish)
    ownerWindow.addEventListener('focusout', schedulePublish)

    const rootObserver = new MutationObserver(schedulePublish)
    rootObserver.observe(containerElement.ownerDocument.documentElement, {
      attributeFilter: ['style'],
      attributes: true,
    })

    return () => {
      rootObserver.disconnect()
      visualViewport.removeEventListener('resize', schedulePublish)
      visualViewport.removeEventListener('scroll', schedulePublish)
      ownerWindow.removeEventListener('resize', schedulePublish)
      ownerWindow.removeEventListener('orientationchange', schedulePublish)
      ownerWindow.removeEventListener('focusin', schedulePublish)
      ownerWindow.removeEventListener('focusout', schedulePublish)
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
