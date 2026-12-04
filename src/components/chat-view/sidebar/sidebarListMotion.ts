import { flushSync } from 'react-dom'

import {
  MOTION_DURATION_ENTER_S,
  MOTION_DURATION_EXIT_S,
  MOTION_EASE_OUT_CSS,
} from '../../../styles/tokens/motion'

/**
 * 侧边栏里的对话换位置、出现、消失时的动画。拖动落位、菜单和快捷键里的置顶、
 * 移到项目、删除，走的都是这一份。
 *
 * FLIP：改之前记下每个元素在屏幕上的位置，同步提交改动，量新的位置，让每个
 * 元素从旧位置滑过来。量的是真实位置，分组标题、项目卡片的出现、消失和高矮
 * 变化都自然算在内。消失的元素在原处留一个替身淡出，新出现的淡入。
 *
 * React 这一侧因此不做任何动画：元素没了就是没了，列表的布局一次到位。让它
 * 留下来播退场动画的话，量到的是它还占着位置的布局，它真正离开时后面的行会
 * 再跳一次。
 */

/**
 * 项目条目（值是项目 id）：展开时是一个列表的范围，折叠时是整行的放下目标。
 * 对话列表：置顶和其余对话两个列表的范围。
 */
export const DROP_PROJECT_ATTRIBUTE = 'data-drop-project'
export const DROP_HISTORY_ATTRIBUTE = 'data-drop-history'
/** 分组标题上（值是分组名）：标题换了元素也认得出是同一个 */
export const HISTORY_GROUP_ATTRIBUTE = 'data-history-group'
/**
 * 满的项目列表里还没列出的下一条，叠在「再显示」那一行下面藏着：「再显示」
 * 像个口袋，拖出一条时下一条从口袋里滑上来补位，拖进一条时最后一条滑进
 * 口袋。拖动时口袋才有实色底、下一条才可见（见 projects.css）
 */
export const PROJECT_PEEK_CLASS = 'yolo-chat-sidebar-project-peek'
/** 拖动时空的置顶区里的「拖到这里置顶」（见 useSidebarConversationSort） */
export const PIN_SLOT_CLASS = 'yolo-chat-sidebar-pin-slot'
/** 消失的元素留在原处淡出的替身 */
const GHOST_CLASS = 'yolo-chat-sidebar-list-ghost'

/** 拿起来的样子（见 sidebar.css）：'lifted' 拿着，'landing' 落位途中 */
export const SORT_STATE_ATTRIBUTE = 'data-sort-state'
/**
 * 项目卡片底边伸缩的距离，写在卡片上：卡片的底色和左侧细线画在伪元素上，
 * 拖动时按它伸长或缩短（见 projects.css），落位后 React 重排出真实的高度
 */
export const CARD_EXTEND_PROPERTY = '--yolo-sort-card-extend'
/** 左侧细线的底边离列表底边的距离，和 projects.css 里的一致 */
const CARD_LINE_INSET_PX = 4
/**
 * 被拖的行在某个项目里（展开的列表里，或悬在折叠的项目上）时带上这个属性，
 * 那个项目的颜色写在 HOST_COLOR_PROPERTY 上，行染成项目色（见 sidebar.css）
 */
const HOST_ATTRIBUTE = 'data-sort-host'
const HOST_COLOR_PROPERTY = '--yolo-sort-host-color'
/** 项目条目内联的项目色（见 projectAppearance 的 projectColorStyle） */
const PROJECT_COLOR_PROPERTY = '--yolo-project-color'

/** 菜单里置顶、移动时，这一条最多滑这么多行 */
const MAX_TRAVEL_ROWS = 3

/** 项目卡片和对话列表：整块移动，里面的元素只补自己相对它的位移 */
const BLOCK_SELECTOR = `[${DROP_PROJECT_ATTRIBUTE}], [${DROP_HISTORY_ATTRIBUTE}]`
/**
 * 列表之后、列表变长时要跟着往下让的单行元素：「更多」「收起」、分组标题、
 * 折叠的更早对话、任务对话入口、空项目的占位。
 */
export const FOLLOWER_SELECTOR = [
  '.yolo-chat-sidebar-project-more-row',
  '.yolo-chat-sidebar-project-conversations-empty',
  '.yolo-chat-history-group',
  '.yolo-chat-list-dropdown-archive-row',
  '.yolo-chat-history-task-entry',
].join(', ')
/** 参与 FLIP 的元素：对话行、项目行、上面那些单行元素，以及整块 */
const FLIP_SELECTOR = [
  BLOCK_SELECTOR,
  '[data-conversation-id]',
  '[data-sort-id]',
  '.yolo-chat-sidebar-project',
  `.${PIN_SLOT_CLASS}`,
  FOLLOWER_SELECTOR,
].join(', ')

/** 把行染成 color 那个项目的颜色；color 为空时撤掉，回到中性的灰 */
export const paintHost = (row: HTMLElement, color: string) => {
  if (color) row.setAttribute(HOST_ATTRIBUTE, '')
  else row.removeAttribute(HOST_ATTRIBUTE)
  row.setCssProps({ [HOST_COLOR_PROPERTY]: color })
}

export const projectColorOf = (project: HTMLElement | null | undefined) =>
  project?.style.getPropertyValue(PROJECT_COLOR_PROPERTY).trim() ?? ''

/** 位移的时长；减弱动态效果时为 0 */
export const listMotionDuration = (win: Window) =>
  win.matchMedia('(prefers-reduced-motion: reduce)').matches
    ? 0
    : MOTION_DURATION_ENTER_S * 1000

/** 同一条对话、同一个分组标题换了元素也是同一个 key，其余的就是元素自己 */
type ItemKey = string | HTMLElement

const keyOf = (element: HTMLElement): ItemKey => {
  const id = element.dataset.conversationId ?? element.dataset.sortId
  if (id) return `conversation:${id}`
  const group = element.getAttribute(HISTORY_GROUP_ATTRIBUTE)
  return group ? `group:${group}` : element
}

const flipElements = (container: HTMLElement): HTMLElement[] =>
  Array.from(container.querySelectorAll<HTMLElement>(FLIP_SELECTOR)).filter(
    (element) => !element.closest(`.${GHOST_CLASS}`),
  )

const isBlock = (element: HTMLElement) => element.matches(BLOCK_SELECTOR)

type SnapshotItem = {
  element: HTMLElement
  rect: DOMRect
  /** 元素没了时留替身用：整行（项目里的对话，行是按钮外面的 li）和它的父元素 */
  root: HTMLElement
  parent: HTMLElement | null
  /** 拖动中已经淡出的行（挤进了「更多」里）不再淡出一次 */
  visible: boolean
}

export type ListSnapshot = {
  items: Map<ItemKey, SnapshotItem>
  /** 展开的项目卡片，连同它的底边在屏幕上的位置 */
  cardBottoms: Map<HTMLElement, number>
  /** 拖动中已经从口袋里滑出来的下一条，落位后不再淡入一次 */
  peeked: Set<HTMLElement>
}

const isExpandedCard = (element: HTMLElement) =>
  element.matches(`[${DROP_PROJECT_ATTRIBUTE}].is-expanded`)

/** 记下此刻每个元素在屏幕上的位置（含拖动、动画途中的位移） */
export function captureList(container: HTMLElement): ListSnapshot {
  const snapshot: ListSnapshot = {
    items: new Map(),
    cardBottoms: new Map(),
    peeked: new Set(),
  }
  for (const element of flipElements(container)) {
    const rect = element.getBoundingClientRect()
    const root = element.closest<HTMLElement>('li') ?? element
    snapshot.items.set(keyOf(element), {
      element,
      rect,
      root,
      parent: root.parentElement,
      visible: element.style.opacity !== '0',
    })
    if (isExpandedCard(element)) {
      const extend = parseFloat(
        element.style.getPropertyValue(CARD_EXTEND_PROPERTY),
      )
      snapshot.cardBottoms.set(
        element,
        rect.bottom + (Number.isNaN(extend) ? 0 : extend),
      )
    }
  }
  container
    .querySelectorAll<HTMLElement>(`.${PROJECT_PEEK_CLASS}`)
    .forEach((element) => {
      if (element.style.opacity === '1') snapshot.peeked.add(element)
    })
  return snapshot
}

/** 这里放出去的位移动画，下一次量位置前要先撤掉 */
const slides = new WeakMap<HTMLElement, Animation>()
const landingTimers = new WeakMap<HTMLElement, number>()

/**
 * 列表已经变成新的样子，让每个元素从快照里的位置滑过来。拖动时写的位移要在
 * 这之前撤掉。返回动画的时长，没有动画时为 0。
 *
 * landedId 是这次动的对话：它带着拿起来的样子压在别的行上面滑过去，落位时
 * 那层淡出。maxTravelRows 限制它滑多远——从列表深处置顶，一路横穿整列没有
 * 意义，只从近处滑过来。
 */
export function playListChange(
  container: HTMLElement,
  before: ListSnapshot,
  {
    landedId,
    maxTravelRows = Infinity,
  }: { landedId: string; maxTravelRows?: number },
): number {
  const win = container.ownerDocument.defaultView
  const ms = win ? listMotionDuration(win) : 0
  if (!win || ms === 0) return 0
  const timing = { duration: ms, easing: MOTION_EASE_OUT_CSS }

  const elements = flipElements(container)
  for (const element of elements) slides.get(element)?.cancel()

  // 先全部量完再统一动：边量边写的话，每写一次，下一次测量都要重算布局
  const landedKey = `conversation:${landedId}`
  const present = new Set<ItemKey>()
  const deltas = new Map<HTMLElement, [number, number]>()
  /** 元素所在的整块自己会移动多少，块里的东西要扣掉 */
  const carriedBy = (element: HTMLElement | null): [number, number] => {
    const block = element?.closest<HTMLElement>(BLOCK_SELECTOR)
    return (block ? deltas.get(block) : undefined) ?? [0, 0]
  }
  const moves: [HTMLElement, number, number][] = []
  const entering: HTMLElement[] = []
  const cards: [HTMLElement, number][] = []
  let landed: HTMLElement | null = null
  for (const element of elements) {
    const key = keyOf(element)
    present.add(key)
    if (key === landedKey) landed = element
    const from = before.items.get(key)?.rect
    if (!from) {
      const peek = element.closest<HTMLElement>('li')
      if (!isBlock(element) && !(peek && before.peeked.has(peek))) {
        entering.push(element)
      }
      continue
    }
    const to = element.getBoundingClientRect()
    let dy = from.top - to.top
    if (key === landedKey) {
      const limit = maxTravelRows * to.height
      dy = Math.max(-limit, Math.min(limit, dy))
    }
    const dx = from.left - to.left
    deltas.set(element, [dx, dy])
    const bottom = before.cardBottoms.get(element)
    if (bottom !== undefined && isExpandedCard(element)) {
      cards.push([element, bottom - dy - to.bottom])
    }
    const [outerX, outerY] = carriedBy(element.parentElement)
    if (Math.abs(dx - outerX) < 0.5 && Math.abs(dy - outerY) < 0.5) continue
    moves.push([element, dx - outerX, dy - outerY])
  }

  // 不在了的：元素没了的在原处留一个替身淡出；成了口袋里那一条、看不见了的，
  // 自己留在原处淡出
  const ghosts: [HTMLElement, HTMLElement, DOMRect, number, number][] = []
  const vacating: [HTMLElement, number][] = []
  for (const [key, { element, rect, root, parent, visible }] of before.items) {
    if (present.has(key) || !visible || isBlock(root)) continue
    if (element.isConnected) {
      const now = element.getBoundingClientRect()
      const [, outerY] = carriedBy(element.parentElement)
      vacating.push([element, rect.top - now.top - outerY])
    } else if (parent?.isConnected) {
      const box = parent.getBoundingClientRect()
      const [outerX, outerY] = carriedBy(parent)
      ghosts.push([
        root,
        parent,
        rect,
        rect.left - box.left - outerX,
        rect.top - box.top - outerY,
      ])
    }
  }

  for (const [element, dx, dy] of moves) {
    slides.set(
      element,
      element.animate(
        [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }],
        timing,
      ),
    )
  }
  for (const element of entering) {
    element.animate([{ opacity: 0 }, { opacity: 1 }], timing)
  }
  for (const [element, dy] of vacating) {
    const stay = `translate(0, ${dy}px)`
    element.animate(
      [
        { transform: stay, opacity: 1, visibility: 'visible' },
        { transform: stay, opacity: 0, visibility: 'visible' },
      ],
      timing,
    )
  }
  for (const [root, parent, rect, left, top] of ghosts) {
    leaveGhost(root, parent, rect, left, top)
  }
  // 卡片的底边和左侧细线。动画豁免：动的是绝对定位的伪元素的底边，只重排它
  // 自己，不影响别的元素
  for (const [card, grow] of cards) {
    if (Math.abs(grow) < 0.5) continue
    card.animate([{ bottom: `${-grow}px` }, { bottom: '0px' }], {
      ...timing,
      pseudoElement: '::before',
    })
    card
      .querySelector('.yolo-chat-sidebar-project-conversations')
      ?.animate(
        [
          { bottom: `${CARD_LINE_INSET_PX - grow}px` },
          { bottom: `${CARD_LINE_INSET_PX}px` },
        ],
        { ...timing, pseudoElement: '::before' },
      )
  }

  // 动的那一条自己可能没有位移（只是它上面的标题没了），别的行照样会从它
  // 这里经过，也要压在上面
  if (landed && (moves.length > 0 || entering.length > 0 || ghosts.length)) {
    settle(landed, win, ms)
  }
  return moves.length + entering.length + ghosts.length + vacating.length > 0
    ? ms
    : 0
}

/** 拿起来的那层跟着滑动淡出，颜色是它落进的地方的：项目里是项目的颜色 */
function settle(row: HTMLElement, win: Window, ms: number) {
  win.clearTimeout(landingTimers.get(row))
  row.setAttribute(SORT_STATE_ATTRIBUTE, 'landing')
  paintHost(
    row,
    projectColorOf(row.closest<HTMLElement>(`[${DROP_PROJECT_ATTRIBUTE}]`)),
  )
  landingTimers.set(
    row,
    win.setTimeout(() => {
      row.removeAttribute(SORT_STATE_ATTRIBUTE)
      paintHost(row, '')
    }, ms),
  )
}

/** 在 parent 里的 left、top 处留一个 root 的替身，淡出后撤掉 */
function leaveGhost(
  root: HTMLElement,
  parent: HTMLElement,
  rect: DOMRect,
  left: number,
  top: number,
) {
  const ghost = root.cloneNode(true) as HTMLElement
  const parts = [ghost, ...Array.from(ghost.querySelectorAll('*'))]
  for (const element of parts) {
    // 替身不是列表里的一行，别的地方按这些属性找行时不能找到它
    for (const { name } of Array.from(element.attributes)) {
      if (name.startsWith('data-') || name === 'id' || name === 'style') {
        element.removeAttribute(name)
      }
    }
  }
  ghost.classList.add(GHOST_CLASS)
  ghost.setAttribute('aria-hidden', 'true')
  ghost.inert = true
  ghost.setCssProps({
    left: `${left}px`,
    top: `${top}px`,
    width: `${rect.width}px`,
    height: `${rect.height}px`,
  })
  parent.appendChild(ghost)
  const fade = ghost.animate([{ opacity: 1 }, { opacity: 0 }], {
    duration: MOTION_DURATION_EXIT_S * 1000,
    easing: MOTION_EASE_OUT_CSS,
    fill: 'forwards',
  })
  fade.onfinish = () => ghost.remove()
  fade.oncancel = () => ghost.remove()
}

/**
 * 在侧边栏里改一条对话（置顶、移到项目、删除），列表的变化带动画。commit 要在
 * 第一个 await 之前就把列表改好。
 */
export function animateListChange<T>(
  container: HTMLElement | null,
  conversationId: string,
  commit: () => T,
): T {
  // 正在拖动：行上有拖动写的位移，松手时会一起落位
  if (!container || container.hasAttribute('data-sorting')) return commit()
  const before = captureList(container)
  let result: T | undefined
  flushSync(() => {
    result = commit()
  })
  playListChange(container, before, {
    landedId: conversationId,
    maxTravelRows: MAX_TRAVEL_ROWS,
  })
  return result as T
}
