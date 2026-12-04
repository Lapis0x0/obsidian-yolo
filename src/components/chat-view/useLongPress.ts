import { type PointerEvent, useCallback, useEffect, useRef } from 'react'

import { getNodeWindow } from '../../utils/dom/window-context'

const LONG_PRESS_MS = 420
/** 手指移动超过这么多就是在滚动 */
const MOVE_TOLERANCE_PX = 8

type Press = { x: number; y: number; cancelTimer: () => void }

/**
 * 移动端对话行的长按（打开操作菜单）。`onTap` 是没等到长按就抬手；不传则轻点
 * 走元素自己的 click。长按之后抬手仍会补一次 click，用 `consumeClick` 吞掉。
 */
export function useLongPress<T extends HTMLElement>({
  enabled,
  onLongPress,
  onTap,
}: {
  enabled: boolean
  onLongPress: (element: T) => void
  onTap?: () => void
}) {
  const pressRef = useRef<Press | null>(null)
  const firedRef = useRef(false)

  const cancel = useCallback(() => {
    pressRef.current?.cancelTimer()
    pressRef.current = null
  }, [])
  useEffect(() => cancel, [cancel])

  const handlers = {
    onPointerDown: (event: PointerEvent<T>) => {
      firedRef.current = false
      if (!event.isPrimary || event.button !== 0) return
      const element = event.currentTarget
      // 行里的按钮、输入框各管各的；行自己就是按钮时不算
      const control =
        event.target instanceof Element
          ? event.target.closest('button, input')
          : null
      if (control && control !== element) return
      // 自己处理轻点时不需要浏览器再补鼠标事件
      if (onTap) event.preventDefault()
      const ownerWindow = getNodeWindow(element)
      const timer = ownerWindow.setTimeout(() => {
        pressRef.current = null
        firedRef.current = true
        onLongPress(element)
      }, LONG_PRESS_MS)
      pressRef.current = {
        x: event.clientX,
        y: event.clientY,
        cancelTimer: () => ownerWindow.clearTimeout(timer),
      }
    },
    onPointerMove: (event: PointerEvent<T>) => {
      const press = pressRef.current
      if (
        press &&
        (Math.abs(event.clientX - press.x) > MOVE_TOLERANCE_PX ||
          Math.abs(event.clientY - press.y) > MOVE_TOLERANCE_PX)
      ) {
        cancel()
      }
    },
    onPointerUp: () => {
      if (!pressRef.current) return
      cancel()
      onTap?.()
    },
    onPointerCancel: cancel,
  }

  return {
    handlers: enabled ? handlers : undefined,
    cancel,
    /** 这次 click 是长按抬手补的：返回 true 并吞掉它 */
    consumeClick: (): boolean => {
      const fired = firedRef.current
      firedRef.current = false
      return fired
    },
  }
}
