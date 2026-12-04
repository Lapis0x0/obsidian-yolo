import { Scope } from 'obsidian'
import { useEffect, useRef } from 'react'

import { useApp } from '../../contexts/app-context'

/**
 * 对话标题的原地编辑框：进入时全选，Enter 或失焦提交，Esc 放弃。空标题或没
 * 改动视为放弃，`onDone` 收到 null。
 */
export function TitleEditor({
  title,
  ariaLabel,
  className,
  onDone,
}: {
  title: string
  ariaLabel: string
  className: string
  onDone: (nextTitle: string | null) => void
}) {
  const app = useApp()
  const settledRef = useRef(false)
  const finish = (value: string | null) => {
    if (settledRef.current) return
    settledRef.current = true
    const trimmed = value?.trim() ?? ''
    onDone(trimmed && trimmed !== title ? trimmed : null)
  }
  const finishRef = useRef(finish)
  finishRef.current = finish

  // Esc 走 keymap：popout 里 React 事件不一定收得到它，抽屉里也要先于关抽屉
  useEffect(() => {
    const scope = new Scope(app.keymap.scope)
    scope.register([], 'Escape', () => {
      finishRef.current(null)
      return false
    })
    app.keymap.pushScope(scope)
    return () => app.keymap.popScope(scope)
  }, [app])

  return (
    <input
      type="text"
      className={className}
      defaultValue={title}
      aria-label={ariaLabel}
      spellCheck={false}
      // 用户刚选了改名，焦点就该落在编辑框里
      autoFocus
      onFocus={(event) => event.currentTarget.select()}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
        event.preventDefault()
        finish(event.currentTarget.value)
      }}
      onBlur={(event) => finish(event.currentTarget.value)}
    />
  )
}
