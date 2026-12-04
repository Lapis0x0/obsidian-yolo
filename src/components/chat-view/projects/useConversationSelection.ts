import { Scope } from 'obsidian'
import {
  type RefObject,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'

import { useApp } from '../../../contexts/app-context'
import { getNodeWindow } from '../../../utils/dom/window-context'

import {
  type MarqueeSelectionHandle,
  attachMarqueeSelection,
} from './marqueeSelection'

/** 复选框放在列表左侧的留白里，至少要这么宽 */
const GUTTER_PX = 32

/** Shift 连选：从上一次点的到这一次点的，两头都算 */
export function rangeOfIds(
  ids: readonly string[],
  from: string | null,
  to: string,
): string[] {
  const end = ids.indexOf(to)
  const start = from === null ? end : ids.indexOf(from)
  if (end === -1) return []
  if (start === -1) return [to]
  return ids.slice(Math.min(start, end), Math.max(start, end) + 1)
}

const findScroller = (element: HTMLElement): HTMLElement | null => {
  for (
    let current = element.parentElement;
    current;
    current = current.parentElement
  ) {
    const { overflowY } = getNodeWindow(current).getComputedStyle(current)
    if (overflowY === 'auto' || overflowY === 'scroll') return current
  }
  return null
}

/**
 * 项目主页对话列表的多选。复选框、Shift 连选、Mod 点击、框选、菜单里的「选择」
 * 都落到同一份选择上；选中一条就进入选择状态，一条不剩就退出。
 */
export function useConversationSelection({
  listRef,
  ids,
  enabled,
}: {
  listRef: RefObject<HTMLElement>
  /** 列表里的对话，按显示顺序 */
  ids: readonly string[]
  /** 改名、菜单打开期间不框选 */
  enabled: boolean
}) {
  const app = useApp()
  const [chosen, setChosen] = useState<ReadonlySet<string>>(() => new Set())
  const [dragging, setDragging] = useState(false)
  const marqueeRef = useRef<MarqueeSelectionHandle | null>(null)
  const [hasGutter, setHasGutter] = useState(false)
  // 被删掉、移走的对话不再算选中
  const selectedIds = useMemo(
    () => ids.filter((id) => chosen.has(id)),
    [chosen, ids],
  )
  const active = selectedIds.length > 0
  const anchorRef = useRef<string | null>(null)
  const latestRef = useRef({ enabled, selectedIds })
  latestRef.current = { enabled, selectedIds }

  const clear = () => {
    anchorRef.current = null
    setChosen(new Set())
  }

  const toggle = (id: string, { range }: { range: boolean }) => {
    const next = new Set(selectedIds)
    if (range) {
      for (const item of rangeOfIds(ids, anchorRef.current, id)) next.add(item)
    } else if (!next.delete(id)) {
      next.add(id)
    }
    anchorRef.current = id
    setChosen(next)
  }

  const isEmpty = ids.length === 0
  useEffect(() => {
    const list = listRef.current
    if (!list || isEmpty) return
    const area = list.closest<HTMLElement>('.yolo-chat-container')
    const scroller = findScroller(list)
    if (!area || !scroller) return
    let before: readonly string[] = []
    const marquee = attachMarqueeSelection({
      area,
      scroller,
      isEnabled: () => latestRef.current.enabled,
      onStart: () => {
        before = latestRef.current.selectedIds
        setDragging(true)
      },
      // 在已选的基础上加，和点行勾选一致；框小了只去掉这次框进来的
      onChange: (hits) => setChosen(new Set([...before, ...hits])),
      onCancel: () => setChosen(new Set(before)),
      onEnd: () => setDragging(false),
    })
    marqueeRef.current = marquee
    return () => {
      marqueeRef.current = null
      marquee.detach()
    }
  }, [listRef, isEmpty])

  // 列表左侧的留白够不够放复选框：窗口窄时列表贴着边
  useLayoutEffect(() => {
    const list = listRef.current
    const scroller = list ? findScroller(list) : null
    if (!list || !scroller) return
    const measure = () =>
      setHasGutter(
        list.getBoundingClientRect().left -
          scroller.getBoundingClientRect().left >=
          GUTTER_PX,
      )
    measure()
    const observer = new (getNodeWindow(list).ResizeObserver)(measure)
    observer.observe(scroller)
    return () => observer.disconnect()
  }, [listRef, isEmpty])

  // Esc 取消框选、退出选择。只管焦点在聊天界面里、或不在任何东西上的时候，别的面板里的
  // Esc 不受影响
  useEffect(() => {
    if (!active && !dragging) return
    const scope = new Scope(app.keymap.scope)
    scope.register([], 'Escape', () => {
      if (marqueeRef.current?.cancel()) return false
      const list = listRef.current
      const focused = list?.ownerDocument.activeElement
      if (
        focused &&
        focused !== list?.ownerDocument.body &&
        !list?.closest('.yolo-chat-container')?.contains(focused)
      ) {
        return
      }
      anchorRef.current = null
      setChosen(new Set())
      return false
    })
    app.keymap.pushScope(scope)
    return () => app.keymap.popScope(scope)
  }, [active, app, dragging, listRef])

  return { selectedIds, active, hasGutter, toggle, clear }
}

export type ConversationSelection = ReturnType<typeof useConversationSelection>
