import {
  getNodeDocument,
  getNodeWindow,
} from '../../../utils/dom/window-context'

const DRAG_DISTANCE_PX = 5
/** 指针离滚动区上下边缘这么近时自动滚动，越近越快 */
const AUTO_SCROLL_EDGE_PX = 40
const AUTO_SCROLL_MAX_SPEED_PX = 16
/** 从这些东西上按下是在用它们自己，不框选。对话行也是按钮，另外放行 */
const CONTROL_SELECTOR =
  'button, a, input, textarea, select, [contenteditable="true"], [role="menu"]'

/** 可以被框中的行上的属性，值是对话 id */
export const MARQUEE_ROW_ATTRIBUTE = 'data-marquee-row'

export type MarqueeRow = {
  id: string
  left: number
  right: number
  top: number
  bottom: number
}

type Point = { x: number; y: number }

export type MarqueeSelectionHandle = {
  /** 取消进行中的拖动；没有在拖时返回 false */
  cancel: () => boolean
  detach: () => void
}

/** 两点围成的框碰到了哪些行。框没有高度时什么都没框到 */
export function hitMarqueeRows(
  rows: readonly MarqueeRow[],
  from: Point,
  to: Point,
): string[] {
  const left = Math.min(from.x, to.x)
  const right = Math.max(from.x, to.x)
  const top = Math.min(from.y, to.y)
  const bottom = Math.max(from.y, to.y)
  if (bottom <= top) return []
  return rows
    .filter(
      (row) =>
        row.left <= right &&
        row.right >= left &&
        row.top < bottom &&
        row.bottom > top,
    )
    .map((row) => row.id)
}

/**
 * 自动滚动的速度，负数向上。只往拖动的方向滚：从滚动区外面起拖时指针本来就在
 * 边缘外，不该一拖就滚。
 */
export function marqueeScrollSpeed(params: {
  startY: number
  pointerY: number
  top: number
  bottom: number
}): number {
  const { startY, pointerY, top, bottom } = params
  const ratio = (distance: number) =>
    AUTO_SCROLL_MAX_SPEED_PX * Math.min(1, distance / AUTO_SCROLL_EDGE_PX)
  if (pointerY < startY && pointerY < top + AUTO_SCROLL_EDGE_PX) {
    return -ratio(top + AUTO_SCROLL_EDGE_PX - pointerY)
  }
  if (pointerY > startY && pointerY > bottom - AUTO_SCROLL_EDGE_PX) {
    return ratio(pointerY - (bottom - AUTO_SCROLL_EDGE_PX))
  }
  return 0
}

const clamp = (value: number, min: number, max: number) =>
  Math.min(Math.max(value, min), max)

/**
 * 在 area 里按住拖动，框选 scroller 里带 MARQUEE_ROW_ATTRIBUTE 的行。起点可以
 * 在 area 的任何地方，控件除外；只有鼠标能框，触屏的滑动是滚动。
 *
 * 拖动过程不经过 React：框是直接挂在 body 上的一个元素，框中的行变了才回调。
 */
export function attachMarqueeSelection({
  area,
  scroller,
  isEnabled,
  onStart,
  onChange,
  onCancel,
  onEnd,
}: {
  area: HTMLElement
  scroller: HTMLElement
  isEnabled: () => boolean
  onStart: () => void
  /** 框中的行变了 */
  onChange: (ids: string[]) => void
  /** 拖动被打断（cancel、窗口失焦），回到起拖前的选择 */
  onCancel: () => void
  /** 拖动结束，不论是松手还是被打断 */
  onEnd: () => void
}): MarqueeSelectionHandle {
  const doc = getNodeDocument(area)
  const win = getNodeWindow(area)
  let start: Point | null = null
  let pointer: Point = { x: 0, y: 0 }
  let drag: {
    box: HTMLElement
    rows: MarqueeRow[]
    /** 起点在滚动区里：随内容滚动 */
    scrollsWithContent: boolean
    startScrollTop: number
    hits: string
    frame: number | null
  } | null = null

  /** 滚动区里看得见的上下边缘：scroll-padding 标出被别的东西盖住的部分 */
  const visibleBounds = () => {
    const rect = scroller.getBoundingClientRect()
    const style = win.getComputedStyle(scroller)
    return {
      top: rect.top + (parseFloat(style.scrollPaddingTop) || 0),
      bottom: rect.bottom - (parseFloat(style.scrollPaddingBottom) || 0),
    }
  }

  const beginDrag = () => {
    const box = doc.body.createDiv({ cls: 'yolo-marquee' })
    const bounds = visibleBounds()
    drag = {
      box,
      rows: Array.from(
        scroller.querySelectorAll<HTMLElement>(`[${MARQUEE_ROW_ATTRIBUTE}]`),
      ).map((element) => {
        const rect = element.getBoundingClientRect()
        return {
          id: element.getAttribute(MARQUEE_ROW_ATTRIBUTE) ?? '',
          left: rect.left,
          right: rect.right,
          // 起拖时的视口坐标，之后按滚动了多少换算
          top: rect.top,
          bottom: rect.bottom,
        }
      }),
      scrollsWithContent:
        start !== null && start.y >= bounds.top && start.y <= bounds.bottom,
      startScrollTop: scroller.scrollTop,
      hits: '',
      frame: null,
    }
    onStart()
  }

  const update = () => {
    if (!drag || !start) return
    drag.frame = null
    const bounds = visibleBounds()
    const speed = marqueeScrollSpeed({
      startY: start.y,
      pointerY: pointer.y,
      top: bounds.top,
      bottom: bounds.bottom,
    })
    if (speed !== 0) {
      const before = scroller.scrollTop
      scroller.scrollBy(0, speed)
      if (scroller.scrollTop !== before) scheduleUpdate()
    }
    const scrolled = scroller.scrollTop - drag.startScrollTop
    const startY = drag.scrollsWithContent ? start.y - scrolled : start.y

    // 框画在 area 以内
    const areaBounds = area.getBoundingClientRect()
    const clampX = (x: number) => clamp(x, areaBounds.left, areaBounds.right)
    const clampY = (y: number) => clamp(y, areaBounds.top, areaBounds.bottom)
    const left = Math.min(clampX(start.x), clampX(pointer.x))
    const right = Math.max(clampX(start.x), clampX(pointer.x))
    const top = Math.min(clampY(startY), clampY(pointer.y))
    const bottom = Math.max(clampY(startY), clampY(pointer.y))
    drag.box.setCssProps({
      left: `${left}px`,
      top: `${top}px`,
      width: `${right - left}px`,
      height: `${bottom - top}px`,
    })

    // 滚出去的行和页头、输入框在同一个高度上，但看不见，不能被框中：滚动区
    // 外面的点收到它的边缘上。起点随内容滚出去的部分是框过的，要算
    const from = {
      x: start.x,
      y: drag.scrollsWithContent
        ? startY
        : clamp(startY, bounds.top, bounds.bottom),
    }
    const to = { x: pointer.x, y: clamp(pointer.y, bounds.top, bounds.bottom) }
    const ids = hitMarqueeRows(
      drag.rows.map((row) => ({
        ...row,
        top: row.top - scrolled,
        bottom: row.bottom - scrolled,
      })),
      from,
      to,
    )
    const hits = ids.join('\n')
    if (hits === drag.hits) return
    drag.hits = hits
    onChange(ids)
  }

  const scheduleUpdate = () => {
    if (drag && drag.frame === null) {
      drag.frame = win.requestAnimationFrame(update)
    }
  }

  const end = () => {
    if (drag) {
      if (drag.frame !== null) win.cancelAnimationFrame(drag.frame)
      drag.box.remove()
      drag = null
      onEnd()
    }
    start = null
    doc.removeEventListener('pointermove', handlePointerMove, true)
    doc.removeEventListener('pointerup', handlePointerUp, true)
    doc.removeEventListener('pointercancel', handleCancel, true)
    win.removeEventListener('blur', handleCancel)
  }

  const handlePointerMove = (event: PointerEvent) => {
    if (!start) return
    pointer = { x: event.clientX, y: event.clientY }
    if (!drag) {
      const distance = Math.hypot(pointer.x - start.x, pointer.y - start.y)
      if (distance < DRAG_DISTANCE_PX) return
      beginDrag()
    }
    scheduleUpdate()
  }

  const handlePointerUp = () => {
    const dragged = drag !== null
    if (dragged) {
      // 落点按最后的指针位置结算，不等下一帧
      update()
      swallowNextClick()
    }
    end()
  }

  const handleCancel = () => {
    const dragged = drag !== null
    end()
    if (dragged) {
      onCancel()
      swallowNextClick()
    }
  }

  /** 在行上松手时浏览器会补一次 click，那不是要打开它 */
  const swallowNextClick = () => {
    const swallow = (event: MouseEvent) => {
      event.preventDefault()
      event.stopPropagation()
    }
    doc.addEventListener('click', swallow, { capture: true, once: true })
    win.setTimeout(
      () => doc.removeEventListener('click', swallow, { capture: true }),
      0,
    )
  }

  const handlePointerDown = (event: PointerEvent) => {
    if (event.button !== 0 || event.pointerType !== 'mouse') return
    const target = event.target as Node | null
    // popout 里的元素属于另一个窗口的构造器，不能用 instanceof
    if (!isEnabled() || !target?.instanceOf(HTMLElement)) return
    const control = target.closest(CONTROL_SELECTOR)
    if (control && !control.hasAttribute(MARQUEE_ROW_ATTRIBUTE)) return
    // 按在滚动条上是在拖滚动条
    if (
      target.scrollHeight > target.clientHeight &&
      event.clientX > target.getBoundingClientRect().left + target.clientWidth
    ) {
      return
    }
    start = { x: event.clientX, y: event.clientY }
    doc.addEventListener('pointermove', handlePointerMove, true)
    doc.addEventListener('pointerup', handlePointerUp, true)
    doc.addEventListener('pointercancel', handleCancel, true)
    win.addEventListener('blur', handleCancel)
  }

  area.addEventListener('pointerdown', handlePointerDown)
  return {
    cancel: () => {
      if (!drag) return false
      handleCancel()
      return true
    },
    detach: () => {
      area.removeEventListener('pointerdown', handlePointerDown)
      end()
    },
  }
}
