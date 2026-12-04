import { useCallback, useEffect, useRef, useState } from 'react'

// 待确认态不应无限挂着，否则下一次不经意的点击就直接删除
const DELETE_CONFIRM_TIMEOUT_MS = 3000

/** 同一条再按一次才是确认；换一条按只是改成等那一条确认 */
export function resolveDeleteConfirmation(
  currentConfirmingId: string | null,
  conversationId: string,
): 'arm' | 'confirm' {
  return currentConfirmingId === conversationId ? 'confirm' : 'arm'
}

/**
 * 删除对话的两步确认：第一下等待确认，第二下才删，超时自动取消。一个列表里的
 * 行内按钮、菜单、键盘快捷键共用一份，不会各自数「这是第几下」。
 */
export function useDeleteConfirmation(
  onConfirm: (conversationId: string) => void,
) {
  const [confirmingId, setConfirmingId] = useState<string | null>(null)
  // 同步镜像：连按两下之间不保证有一次渲染
  const confirmingIdRef = useRef<string | null>(null)
  const timerRef = useRef<number | null>(null)
  const onConfirmRef = useRef(onConfirm)
  onConfirmRef.current = onConfirm

  /** 不传 id 则无论在等哪一条都取消 */
  const reset = useCallback((conversationId?: string) => {
    if (
      conversationId !== undefined &&
      confirmingIdRef.current !== conversationId
    ) {
      return
    }
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
    confirmingIdRef.current = null
    setConfirmingId(null)
  }, [])

  const request = useCallback(
    (conversationId: string) => {
      const result = resolveDeleteConfirmation(
        confirmingIdRef.current,
        conversationId,
      )
      reset()
      if (result === 'confirm') {
        onConfirmRef.current(conversationId)
        return
      }
      confirmingIdRef.current = conversationId
      setConfirmingId(conversationId)
      timerRef.current = window.setTimeout(
        () => reset(),
        DELETE_CONFIRM_TIMEOUT_MS,
      )
    },
    [reset],
  )

  useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    },
    [],
  )

  return { confirmingId, request, reset }
}
