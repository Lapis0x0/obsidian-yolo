import {
  MOTION_DURATION_ENTER_S,
  MOTION_DURATION_FEEDBACK_S,
  MOTION_EASE_OUT_CSS,
} from '../../../styles/tokens/motion'

/**
 * 侧边栏在常驻列和窄轨之间切换时的动画。布局一次到位，动画只把看得见的东西
 * 从旧位置送到新位置，不逐帧重排，长对话也不卡：
 *
 * - 侧边栏的面板始终是常驻列那么宽，窄轨只露出左边一条（clip-path），右边缘
 *   的位置就是露出多少，收起是把右边缘推过去；
 * - 开关、钉住的 Agent、项目图标在两种形态里都有，从旧位置滑到新位置，项目
 *   图标大小不同，同时缩放；
 * - 新对话是同一个按钮变大变小，铅笔图标原地不动；
 * - 标题和对话列表淡入淡出；
 * - 对话区和原生标题栏里的东西跟着挪。
 */

/** 两种形态里都有的东西，值是它的名字 */
export const SIDEBAR_ITEM_ATTRIBUTE = 'data-sidebar-item'
/** 只在常驻列里有的东西：窄轨里不显示，切换时淡入淡出 */
export const SIDEBAR_FADE_ATTRIBUTE = 'data-sidebar-fade'

const PANEL_SELECTOR = ':scope > .yolo-chat-sidebar-panel'
const NEW_CHAT_SELECTOR = '.yolo-chat-sidebar-new-chat'
const NEW_CHAT_MAIN_SELECTOR = '.yolo-chat-sidebar-new-chat-main'

/** 新对话在两种形态里的样子：大小、圆角、图标左边的内边距都不同 */
type NewChatBox = {
  left: number
  top: number
  width: number
  height: number
  radius: string
  padding: string
}

type SidebarSnapshot = {
  /** 右边缘离面板右侧多远 */
  inset: number
  items: Map<string, DOMRect>
  fades: Map<string, { top: number; opacity: number }>
  newChat: NewChatBox | null
  chatCenter: number | null
  /** 原生标题栏左侧的导航按钮和标题 */
  headerLefts: Map<HTMLElement, number>
}

function measureNewChat(newChat: HTMLElement | null): NewChatBox | null {
  const win = newChat?.ownerDocument.defaultView
  if (!newChat || !win) return null
  const { left, top, width, height } = newChat.getBoundingClientRect()
  const main = newChat.querySelector(NEW_CHAT_MAIN_SELECTOR)
  return {
    left,
    top,
    width,
    height,
    radius: win.getComputedStyle(newChat).borderRadius,
    padding: main ? win.getComputedStyle(main).paddingInlineStart : '',
  }
}

const centerOf = (element: Element) => {
  const rect = element.getBoundingClientRect()
  return rect.left + rect.width / 2
}

/** 侧边栏里自己滚动的区域：常驻列的列表、窄轨的项目 */
const SCROLLER_SELECTOR =
  '.yolo-chat-sidebar-scroll, .yolo-chat-sidebar-rail-projects'

/**
 * 看得见时的位置。滚出视野的不算：从看不见的地方滑出来，像是从别的东西底下
 * 钻出来，不如在新位置淡入
 */
function visibleRect(element: Element): DOMRect | null {
  const rect = element.getBoundingClientRect()
  const scroller = element.closest(SCROLLER_SELECTOR)
  if (!scroller) return rect
  const bounds = scroller.getBoundingClientRect()
  return rect.bottom > bounds.top && rect.top < bounds.bottom ? rect : null
}

const partsOf = (sidebar: HTMLElement) => {
  const shell = sidebar.parentElement
  return {
    panel: sidebar.querySelector<HTMLElement>(PANEL_SELECTOR),
    newChat: sidebar.querySelector<HTMLElement>(NEW_CHAT_SELECTOR),
    items: Array.from(
      sidebar.querySelectorAll<HTMLElement>(`[${SIDEBAR_ITEM_ATTRIBUTE}]`),
    ),
    fades: Array.from(
      sidebar.querySelectorAll<HTMLElement>(`[${SIDEBAR_FADE_ATTRIBUTE}]`),
    ),
    chat: shell?.querySelector<HTMLElement>(':scope > .yolo-chat-container'),
    headerParts: Array.from(
      shell
        ?.closest(".workspace-leaf-content[data-type='yolo-chat-view']")
        ?.querySelectorAll<HTMLElement>(
          ':scope > .view-header > .view-header-left, :scope > .view-header > .view-header-title-container',
        ) ?? [],
    ),
  }
}

/** 记下此刻的样子（动画途中再点一下时，就是途中的样子） */
export function captureSidebar(sidebar: HTMLElement): SidebarSnapshot {
  const win = sidebar.ownerDocument.defaultView
  const { panel, newChat, items, fades, chat, headerParts } = partsOf(sidebar)
  // 动画途中是写死的 inset，可能缩写成一个值；静止时不是（没有，或是 calc），
  // 右边缘就在侧边栏自己的宽度上
  const clip = panel
    ? /^inset\(([\d.px ]+)\)$/.exec(
        win?.getComputedStyle(panel).clipPath ?? '',
      )?.[1]
    : undefined
  const [top, right = top] = clip?.split(' ') ?? []
  return {
    inset:
      right === undefined
        ? (panel?.offsetWidth ?? 0) - sidebar.offsetWidth
        : parseFloat(right),
    items: new Map(
      items.flatMap((element) => {
        const rect = visibleRect(element)
        return rect
          ? [[element.getAttribute(SIDEBAR_ITEM_ATTRIBUTE) ?? '', rect]]
          : []
      }),
    ),
    fades: new Map(
      fades.map((element) => {
        const style = win?.getComputedStyle(element)
        return [
          element.getAttribute(SIDEBAR_FADE_ATTRIBUTE) ?? '',
          {
            top: element.getBoundingClientRect().top,
            opacity:
              style?.visibility === 'hidden'
                ? 0
                : parseFloat(style?.opacity ?? '1'),
          },
        ]
      }),
    ),
    newChat: measureNewChat(newChat),
    chatCenter: chat ? centerOf(chat) : null,
    headerLefts: new Map(
      headerParts.map((element) => [
        element,
        element.getBoundingClientRect().left,
      ]),
    ),
  }
}

/** 正在播的动画，再切换一次时先撤掉，量到的才是真实布局 */
const running = new WeakMap<HTMLElement, Animation[]>()

/** 已经切换成新形态，从快照里的样子动画过来 */
export function playSidebarToggle(
  sidebar: HTMLElement,
  before: SidebarSnapshot,
) {
  const win = sidebar.ownerDocument.defaultView
  for (const animation of running.get(sidebar) ?? []) animation.cancel()
  if (!win || win.matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const { panel, newChat, items, fades, chat, headerParts } = partsOf(sidebar)
  if (!panel) return

  // 先量完再统一动，见 sidebarListMotion
  const inset = panel.offsetWidth - sidebar.offsetWidth
  const newChatTo = measureNewChat(newChat)
  /** 元素、位移、缩放（以中心为原点） */
  const moves: [HTMLElement, number, number, number][] = []
  const entering: HTMLElement[] = []
  for (const element of items) {
    const from = before.items.get(
      element.getAttribute(SIDEBAR_ITEM_ATTRIBUTE) ?? '',
    )
    const to = element.getBoundingClientRect()
    if (!from || to.width === 0) {
      entering.push(element)
      continue
    }
    moves.push([
      element,
      from.left + from.width / 2 - (to.left + to.width / 2),
      from.top + from.height / 2 - (to.top + to.height / 2),
      from.width / to.width,
    ])
  }
  if (newChat && newChatTo && before.newChat) {
    moves.push([
      newChat,
      before.newChat.left - newChatTo.left,
      before.newChat.top - newChatTo.top,
      1,
    ])
  }
  if (chat && before.chatCenter !== null) {
    // 正文居中：对话区少了或多了一截，正文只挪它的一半
    moves.push([chat, before.chatCenter - centerOf(chat), 0, 1])
  }
  for (const element of headerParts) {
    const from = before.headerLefts.get(element)
    if (from === undefined) continue
    moves.push([element, from - element.getBoundingClientRect().left, 0, 1])
  }
  const faded = fades.map((element) => {
    const from = before.fades.get(
      element.getAttribute(SIDEBAR_FADE_ATTRIBUTE) ?? '',
    )
    const hidden = win.getComputedStyle(element).visibility === 'hidden'
    return {
      element,
      hidden,
      opacity: from?.opacity ?? 0,
      // 淡出的留在原处，不跟着别的东西的新位置跳
      dy: hidden && from ? from.top - element.getBoundingClientRect().top : 0,
    }
  })

  const timing = {
    duration: MOTION_DURATION_ENTER_S * 1000,
    easing: MOTION_EASE_OUT_CSS,
  }
  const animations: Animation[] = []
  // 动画豁免：clip-path 只重画侧边栏这一块，不重排
  animations.push(
    panel.animate(
      [
        { clipPath: `inset(0px ${before.inset}px 0px 0px)` },
        { clipPath: `inset(0px ${inset}px 0px 0px)` },
      ],
      timing,
    ),
    panel.animate(
      [
        { transform: `translateX(${inset - before.inset}px)` },
        { transform: 'none' },
      ],
      { ...timing, pseudoElement: '::after' },
    ),
  )
  for (const [element, dx, dy, scale] of moves) {
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5 && Math.abs(scale - 1) < 0.01)
      continue
    animations.push(
      element.animate(
        [
          { transform: `translate(${dx}px, ${dy}px) scale(${scale})` },
          { transform: 'none' },
        ],
        timing,
      ),
    )
  }
  // 淡入先慢后快：滑动的东西快到位了它们才显出来，途中不叠在一起
  const fadeIn = { duration: timing.duration, easing: 'ease-in' }
  for (const element of entering) {
    animations.push(element.animate([{ opacity: 0 }, { opacity: 1 }], fadeIn))
  }
  // 动画豁免：新对话变大变小只重排它自己；用 transform 缩放会把圆角和文字
  // 压扁。图标左边的内边距和方块的平移一起变，图标原地不动
  const newChatFrom = before.newChat
  if (
    newChat &&
    newChatTo &&
    newChatFrom &&
    (Math.abs(newChatTo.width - newChatFrom.width) > 0.5 ||
      Math.abs(newChatTo.height - newChatFrom.height) > 0.5)
  ) {
    animations.push(
      newChat.animate(
        [
          {
            width: `${newChatFrom.width}px`,
            height: `${newChatFrom.height}px`,
            borderRadius: newChatFrom.radius,
          },
          {
            width: `${newChatTo.width}px`,
            height: `${newChatTo.height}px`,
            borderRadius: newChatTo.radius,
          },
        ],
        timing,
      ),
    )
    const main = newChat.querySelector<HTMLElement>(NEW_CHAT_MAIN_SELECTOR)
    if (main) {
      animations.push(
        main.animate(
          [
            { paddingInlineStart: newChatFrom.padding },
            { paddingInlineStart: newChatTo.padding },
          ],
          timing,
        ),
      )
    }
  }
  for (const { element, hidden, opacity, dy } of faded) {
    animations.push(
      hidden
        ? element.animate(
            [
              {
                opacity,
                visibility: 'visible',
                transform: `translateY(${dy}px)`,
              },
              {
                opacity: 0,
                visibility: 'visible',
                transform: `translateY(${dy}px)`,
              },
            ],
            { duration: MOTION_DURATION_FEEDBACK_S * 1000, easing: 'ease' },
          )
        : element.animate([{ opacity }, { opacity: 1 }], fadeIn),
    )
  }
  running.set(sidebar, animations)
}

/**
 * 搜索框里有了字 / 清空了：新对话和 Agent 那一块（actions）淡出让位或回来，
 * 下面的列表滑到新位置。
 */
export function playSearchShift(
  list: HTMLElement,
  actions: HTMLElement,
  searching: boolean,
) {
  const win = list.ownerDocument.defaultView
  if (!win || win.matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const from = actions.offsetHeight * (searching ? 1 : -1)
  const timing = {
    duration: MOTION_DURATION_ENTER_S * 1000,
    easing: MOTION_EASE_OUT_CSS,
  }
  list.animate(
    [
      { transform: `translateY(${from}px)`, opacity: 0 },
      { transform: 'none', opacity: 1 },
    ],
    timing,
  )
}
