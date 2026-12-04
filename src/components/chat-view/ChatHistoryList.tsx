import {
  Check,
  ChevronLeft,
  ChevronRight,
  Ellipsis,
  Pin,
  Search,
  Trash2,
} from 'lucide-react'
import { Platform, Scope } from 'obsidian'
import {
  memo,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react'

import { useApp } from '../../contexts/app-context'
import { useLanguage } from '../../contexts/language-context'
import type { AgentConversationRunSummary } from '../../core/agent/service'
import {
  type CliRuntimeId,
  getCliRuntimeDescriptor,
} from '../../core/cli-runtime'
import {
  type ChatConversationMetadata,
  getChatConversationOrigin,
} from '../../database/json/chat/types'
import { getConversationDisplayTitle } from '../../hooks/useChatHistory'
import { useChatManager } from '../../hooks/useJsonManagers'
import type { SerializedChatMessage } from '../../types/chat'
import type { ContentPart } from '../../types/llm/request'
import type { ChatProject } from '../../types/project.types'
import {
  getNodeDocument,
  getNodeWindow,
  isInstanceOf,
} from '../../utils/dom/window-context'

import {
  type ChatHistorySection,
  type ChatHistoryTimeGroup,
  type ChatListOrderSnapshot,
  type TaskConversationOrigin,
  type TaskOriginFilter,
  captureChatListOrder,
  groupChatHistoryByTime,
  partitionChatHistory,
  sortChatListForDisplay,
} from './chat-history-list'
import { editorStateToPlainText } from './chat-input/utils/editor-state-to-plain-text'
import type { ContextMenuAnchor } from './ContextMenu'
import { ConversationMenu } from './ConversationMenu'
import { HISTORY_GROUP_ATTRIBUTE } from './sidebar/sidebarListMotion'
import {
  SORT_CAPPED_ATTRIBUTE,
  sortableRowAttributes,
} from './sidebar/useSidebarConversationSort'
import { useDeleteConfirmation } from './useDeleteConfirmation'
import { useLongPress } from './useLongPress'

function useLatestRef<T>(value: T) {
  const ref = useRef(value)
  ref.current = value
  return ref
}

type ChatListKeymapScope = {
  register: Scope['register']
}

export type ChatListPanelKeyHandlers = {
  /** 改名编辑态中：取消改名。否则：清空并收起搜索，或让列表交出焦点。 */
  onEscape: () => void
  /**
   * 改名输入框持有焦点时，方向键 / Enter / 快捷键必须放行给输入框，
   * 不能当成列表导航。返回 true 时对应绑定不 preventDefault。
   */
  shouldIgnoreListKeys: () => boolean
  onNavigate: (direction: 'up' | 'down') => void
  onOpen: () => void
  onDelete: () => void
  onTogglePin: () => void
  onRename: () => void
}

/**
 * 焦点在历史列表里期间 push 的 keymap scope。键位与
 * `resolveChatListSearchKeyboardAction` 一致，但挂在 `app.keymap` 上——
 * 主窗口 / popout 共用同一套 scope 栈，不再依赖列表 DOM 是否收到 keydown。
 */
export function registerChatListPanelKeys(
  scope: ChatListKeymapScope,
  handlers: ChatListPanelKeyHandlers,
): void {
  const runListAction = (action: () => void): false | undefined => {
    if (handlers.shouldIgnoreListKeys()) return undefined
    action()
    return false
  }

  scope.register([], 'Escape', () => {
    handlers.onEscape()
    return false
  })
  scope.register([], 'ArrowUp', () =>
    runListAction(() => handlers.onNavigate('up')),
  )
  scope.register([], 'ArrowDown', () =>
    runListAction(() => handlers.onNavigate('down')),
  )
  scope.register([], 'Enter', () => runListAction(handlers.onOpen))
  scope.register(['Mod'], 'Backspace', () => runListAction(handlers.onDelete))
  scope.register(['Mod', 'Shift'], 'S', () =>
    runListAction(handlers.onTogglePin),
  )
  scope.register(['Mod'], 'R', () => runListAction(handlers.onRename))
}

/**
 * issue #567：↑/↓ 移动高亮的下一个索引，纯函数——panel keymap
 * scope 的 ArrowUp/ArrowDown 绑定使用。到底/到顶不回绕（clamp，不取模），
 * currentIndex 传 -1 表示还没有高亮项，从第一条开始移动。
 */
export function computeNextHighlightedIndex(
  currentIndex: number,
  direction: 'up' | 'down',
  length: number,
): number {
  if (length === 0) return -1
  const base = currentIndex < 0 ? 0 : currentIndex
  return direction === 'up'
    ? Math.max(0, base - 1)
    : Math.min(length - 1, base + 1)
}

/**
 * issue #567：快捷键 → 动作的判定，纯函数。搜索框 onKeyDown 用它
 * 判断「这是不是已经交给 panel scope 的键」：是则放行给 keymap，不是则
 * stopPropagation，避免打字漏到宿主热键。真正执行动作的是
 * `registerChatListPanelKeys`，不再走 React 事件。
 *
 * 键位取舍（审计结论）：
 * - 置顶用 Mod+Shift+S（Star 助记），前两版都被推翻：最初的 Mod+P 是
 *   Obsidian「打开命令面板」默认全局热键；第二版 Mod+Shift+P 在用户系统上
 *   被 macOS 级全局快捷键吞掉（window 捕获层探针实测：修饰键 keydown 到达、
 *   字母 P 的事件根本没进渲染进程——这类系统级占用 App 层面无从拦截）。
 * - 删除用 Mod+Backspace：未发现与 Obsidian 默认热键冲突。
 * - 改名用 Mod+R，不用最初实现的 F2：F2 是 Obsidian 默认热键
 *   workspace:edit-file-title，宿主 keymap 在捕获层就把事件消费掉（实测
 *   keydown 根本到不了弹层的 React 委托层）；且 mac 默认键盘布局下 F2 是
 *   亮度键、需要按 Fn 才发得出来，双重不可用。Mod+R 在默认与自定义热键
 *   注册表中均空闲。
 */
export type ChatListSearchKeyboardAction =
  | { type: 'navigate'; direction: 'up' | 'down' }
  | { type: 'open' }
  | { type: 'delete' }
  | { type: 'togglePin' }
  | { type: 'rename' }

export function resolveChatListSearchKeyboardAction(
  event: Pick<
    KeyboardEvent,
    'key' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'
  >,
  isMac: boolean,
): ChatListSearchKeyboardAction | null {
  const modKey = isMac ? event.metaKey : event.ctrlKey
  if (event.key === 'ArrowUp') return { type: 'navigate', direction: 'up' }
  if (event.key === 'ArrowDown') {
    return { type: 'navigate', direction: 'down' }
  }
  if (event.key === 'Enter' && !modKey && !event.altKey) {
    return { type: 'open' }
  }
  if (modKey && !event.shiftKey && event.key === 'Backspace') {
    return { type: 'delete' }
  }
  if (modKey && event.shiftKey && event.key.toLowerCase() === 's') {
    return { type: 'togglePin' }
  }
  if (
    modKey &&
    !event.shiftKey &&
    !event.altKey &&
    event.key.toLowerCase() === 'r'
  ) {
    return { type: 'rename' }
  }
  return null
}

/**
 * issue #567：标题从尾部截断改为中间截断，保住末尾若干个字符——分支
 * 会话常见的 "xxx (copy)" 后缀原先被尾部 ellipsis 吃掉，副本和原件在列表里
 * 分辨不出来。TITLE_TAIL_LENGTH 取 12：常见后缀 " (copy)" 是 7 个字符，留出
 * 几个字符余量避免贴边。按 code point（而非 UTF-16 code unit）切，避免劈裂
 * 中文/emoji——与 src/core/project-instructions.ts 里 truncateUtf8ToBytes 的
 * Array.from(text) 处理码点的既有写法保持一致，不引入 Intl.Segmenter 这个新
 * 依赖。
 *
 * 为什么必须测量、不能纯 CSS：任何「头段占固定盒子 + 整字截断」的布局方案，
 * 整字排布都不可能恰好填满 flex 分下来的盒子宽度，余数（最宽一个字形，CJK
 * ≈ 1em）必然留在省略号与尾段之间，正是全场最显眼的位置。原生中间截断
 * （macOS Finder）没有缝，是因为它先算好 `头…尾` 字符串再整段排版——余数
 * 落到整个标题末尾的空白里。这里照此办理：canvas measureText + 二分找最长
 * 可容纳前缀，渲染成单个文本节点。
 */
const TITLE_TAIL_LENGTH = 12
const TITLE_ELLIPSIS = '…'

export function splitTitleForMiddleTruncation(title: string): {
  head: string
  tail: string
} {
  const codePoints = Array.from(title)
  if (codePoints.length <= TITLE_TAIL_LENGTH) {
    return { head: '', tail: title }
  }
  const splitIndex = codePoints.length - TITLE_TAIL_LENGTH
  return {
    head: codePoints.slice(0, splitIndex).join(''),
    tail: codePoints.slice(splitIndex).join(''),
  }
}

/**
 * 拼出 `头部前缀…尾段` 使其宽度不超过 availableWidth。宽度随前缀码点数
 * 单调不减（trimEnd 只会持平或回退），二分成立。省略号两侧的边界空白
 * trim 掉，避免 "… 尾段" 里出现字面空格。纯函数，测量器注入，可单测。
 */
export function computeMiddleTruncatedTitle(
  title: string,
  availableWidth: number,
  measureWidth: (text: string) => number,
): string {
  if (measureWidth(title) <= availableWidth) {
    return title
  }
  const { head, tail } = splitTitleForMiddleTruncation(title)
  if (!head) {
    // 标题本身不超过尾段长度：中间截断无意义，交给容器裁切
    return title
  }
  const trimmedTail = tail.trimStart()
  const headCodePoints = Array.from(head)
  const candidate = (count: number) =>
    `${headCodePoints.slice(0, count).join('').trimEnd()}${TITLE_ELLIPSIS}${trimmedTail}`
  let low = 0
  let high = headCodePoints.length
  while (low < high) {
    const mid = Math.ceil((low + high) / 2)
    if (measureWidth(candidate(mid)) <= availableWidth) {
      low = mid
    } else {
      high = mid - 1
    }
  }
  return candidate(low)
}

/** 每个 Document 一个共享的测量 canvas（popout 窗口有自己的 Document）。 */
const titleMeasurementContexts = new WeakMap<
  Document,
  CanvasRenderingContext2D
>()

function getTitleMeasurer(el: HTMLElement): ((text: string) => number) | null {
  const doc = getNodeDocument(el)
  let ctx = titleMeasurementContexts.get(doc) ?? null
  if (!ctx) {
    ctx = doc.createElement('canvas').getContext('2d')
    if (!ctx) {
      return null
    }
    titleMeasurementContexts.set(doc, ctx)
  }
  const style = getNodeWindow(el).getComputedStyle(el)
  ctx.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
  const context = ctx
  return (text) => context.measureText(text).width
}

/**
 * 中间截断的落地钩子。容器里放一个不可见的 ghost span（完整标题）撑出
 * 理想宽度，flex 收缩后的容器实际宽度即截断计算的可用宽度；可见文本
 * 绝对定位铺在同一个盒子上，内容变化不影响布局，不会形成测量反馈环。
 * 元素用 callback ref 接（编辑态会卸载重挂标题节点，useRef 接不到重挂），
 * 状态全部局部于 ChatListItem，不破坏其 memo 契约。
 */
function useMiddleTruncatedTitle(title: string): {
  titleTextRef: (el: HTMLSpanElement | null) => void
  truncatedTitle: string
} {
  const [el, setEl] = useState<HTMLSpanElement | null>(null)
  const [truncatedTitle, setTruncatedTitle] = useState(title)

  useEffect(() => {
    setTruncatedTitle(title)
    if (!el) {
      return
    }
    const recompute = () => {
      // 是否需要截断以 DOM 自己的溢出判定为准（ghost 撑出 scrollWidth），
      // 避免 canvas 与 DOM 排版的亚像素分歧把恰好放得下的标题误截
      if (el.scrollWidth <= el.clientWidth) {
        setTruncatedTitle(title)
        return
      }
      const measure = getTitleMeasurer(el)
      if (!measure) {
        return
      }
      // 1px 余量吸收 canvas 与 DOM 的亚像素差异，防可见文本溢出被裁边
      const available = el.getBoundingClientRect().width - 1
      setTruncatedTitle(computeMiddleTruncatedTitle(title, available, measure))
    }
    // 不手动跑首次 recompute：observe() 对已渲染元素保证补发一次初始回调，
    // 手动再跑等于所有行全都测量两遍（实测占弹层打开长任务的 ~33ms）。
    // content-visibility 跳过的视口外行初始回调可能不来，此时保持完整标题
    // （正确的兜底），滚入视口时尺寸从 0 变化、回调自然触发。
    const observer = new ResizeObserver(recompute)
    observer.observe(el)
    return () => observer.disconnect()
  }, [title, el])

  return { titleTextRef: setEl, truncatedTitle }
}

function TitleInput({
  value,
  disabled,
  onChange,
  onSubmit,
}: {
  value: string
  disabled?: boolean
  onChange: (value: string) => void
  onSubmit: (title: string) => void
}) {
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (inputRef.current) {
      inputRef.current.select()
      inputRef.current.scrollLeft = 0
    }
  }, [])

  return (
    <input
      ref={inputRef}
      type="text"
      value={value}
      disabled={disabled}
      className="yolo-chat-list-dropdown-item-title-input"
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') {
          e.stopPropagation()
        }
        if (e.key === 'Enter' && !disabled) {
          onSubmit(value)
        }
      }}
      maxLength={100}
    />
  )
}

/** 两字母的运行时标记，侧边栏项目下的对话行也用它 */
export function ChatRuntimeBadge({ runtimeId }: { runtimeId: CliRuntimeId }) {
  const { t } = useLanguage()
  const descriptor = getCliRuntimeDescriptor(runtimeId)
  const fullLabel = t(descriptor.labelKey, descriptor.defaultLabel)

  return (
    <span
      className={`yolo-runtime-badge yolo-runtime-badge--${runtimeId}`}
      data-runtime-id={runtimeId}
      aria-label={fullLabel}
      title={fullLabel}
    >
      {t(descriptor.shortLabelKey, descriptor.defaultShortLabel)}
    </span>
  )
}

/**
 * issue #567：仿 Obsidian 快速切换器 prompt-instructions 的键位图例，
 * 静态展示、不参与列表的 content-visibility 按需渲染（渲染在 <ul> 外）。
 * 桌面端专属——`Platform.isMobile` 下没有物理键盘，图例没有意义（这里刻意用
 * isMobile 而非组件其余处用的 isMobileApp：图例要跟着「有没有键盘」的布局
 * 判断走，不是「是不是原生 App 壳」）。
 *
 * 键位符号（⌘/Ctrl/⇧/Shift/F2/↑↓/↵/⌫）视为键盘物理标注，不当作语言文本走
 * i18n——同一个惯例在所有主流软件的快捷键图例里都成立（VSCode/JetBrains/
 * Obsidian 自身的 Hotkeys 设置页都不翻译 Ctrl/Shift/F2）；图例每一项的动作
 * 描述（导航/打开/删除/置顶/改名）才是语言文本，走 i18n。
 */
function ChatListKeyboardLegend() {
  const { t } = useLanguage()
  const modLabel = Platform.isMacOS ? '⌘' : 'Ctrl+'
  const shiftLabel = Platform.isMacOS ? '⇧' : 'Shift+'
  const items: { key: string; label: string }[] = [
    {
      key: '↑↓',
      label: t('sidebar.chatList.legend.navigate', 'Navigate'),
    },
    { key: '↵', label: t('sidebar.chatList.legend.open', 'Open') },
    {
      key: `${modLabel}⌫`,
      label: t('sidebar.chatList.legend.delete', 'Delete'),
    },
    {
      key: `${modLabel}${shiftLabel}S`,
      label: t('sidebar.chatList.legend.pin', 'Pin'),
    },
    {
      key: `${modLabel}R`,
      label: t('sidebar.chatList.legend.rename', 'Rename'),
    },
  ]
  return (
    <div className="yolo-chat-list-legend" aria-hidden="true">
      {items.map((item) => (
        <span className="yolo-chat-list-legend-item" key={item.label}>
          <kbd className="yolo-chat-list-legend-key">{item.key}</kbd>
          <span className="yolo-chat-list-legend-label">{item.label}</span>
        </span>
      ))}
    </div>
  )
}

// memo 是打开面板期间的性能承重墙：流式回复让父组件按帧重渲，列表项必须在
// props 浅比较处全部拦下。契约是所有回调 props 每帧引用稳定（由 itemHandlers
// 的 useLatestRef 层保证）、数据 props 都是原始值或帧间稳定引用（runSummary
// 的 Map 只在语义事件时重建）。往这里新增 props 时不要传每次渲染新建的
// 对象/闭包，否则卡顿会无声复活。
const ChatListItem = memo(function ChatListItem({
  title,
  displayTitle,
  cliRuntimeId,
  runSummary,
  isCurrent,
  isFocused,
  shouldScrollIntoView,
  isEditing,
  isUpdatingTitle,
  isPinned,
  canPin,
  isRetrying,
  isConfirmingDelete,
  onMouseEnter,
  onMouseLeave,
  onSelect,
  onRequestDelete,
  onFinishEdit,
  onOpenMenu,
  onContextMenu,
  isContextMenuOpen,
  isMobile,
  conversationId,
  sortGroup,
}: {
  title: string
  displayTitle?: string
  cliRuntimeId?: CliRuntimeId
  runSummary?: AgentConversationRunSummary
  isCurrent: boolean
  isFocused: boolean
  shouldScrollIntoView: boolean
  isEditing: boolean
  isUpdatingTitle: boolean
  isPinned: boolean
  canPin: boolean
  isRetrying: boolean
  /** issue #567：确认态提升到 ChatListDropdown，键盘删除快捷键和行内
   *  删除按钮共用同一份状态（见 resolveChatListDeleteConfirmation）。 */
  isConfirmingDelete: boolean
  onMouseEnter: (conversationId: string) => void
  onMouseLeave: (conversationId: string) => void
  onSelect: (conversationId: string) => void
  onRequestDelete: (conversationId: string) => void
  onFinishEdit: (conversationId: string, title: string) => void
  /** ⋯ 按钮与移动端长按：在这一行下方打开操作菜单（无指针坐标，锚在行上） */
  onOpenMenu: (conversationId: string, cardEl: HTMLElement) => void
  onContextMenu?: (
    conversationId: string,
    cardEl: HTMLElement,
    clientX: number,
    clientY: number,
  ) => void
  isContextMenuOpen?: boolean
  isMobile?: boolean
  conversationId: string
  /**
   * 这一行可以拖动时所在的组：在组里拖动排序，或拖进侧边栏的项目（见
   * useSidebarConversationSort）。不传则不能拖。
   */
  sortGroup?: 'pinned' | 'conversations'
}) {
  const { t } = useLanguage()
  const moreActionsLabelId = useId()
  const itemRef = useRef<HTMLLIElement | null>(null)
  const [editingTitle, setEditingTitle] = useState(title)
  const resolvedTitle = displayTitle ?? title
  const { titleTextRef, truncatedTitle } =
    useMiddleTruncatedTitle(resolvedTitle)
  const confirmDeleteLabel = t(
    'sidebar.chatList.confirmDelete',
    'Click again to delete',
  )
  const { handlers: longPressHandlers, cancel: cancelPress } =
    useLongPress<HTMLLIElement>({
      enabled: Boolean(isMobile) && !isEditing,
      onLongPress: (element) => onOpenMenu(conversationId, element),
      onTap: () => onSelect(conversationId),
    })

  useEffect(() => {
    if (isFocused && shouldScrollIntoView && itemRef.current) {
      itemRef.current.scrollIntoView({
        block: 'nearest',
      })
    }
  }, [isFocused, shouldScrollIntoView])

  useEffect(() => {
    if (isEditing) {
      setEditingTitle(title)
    }
  }, [isEditing, title])

  return (
    <li
      ref={itemRef}
      data-conversation-id={conversationId}
      tabIndex={-1}
      {...(sortGroup && !isEditing
        ? sortableRowAttributes(conversationId, sortGroup)
        : undefined)}
      // 松开才选中：按下后拖动是在拖这一行，不该先把对话打开
      onClick={(e) => {
        if (isMobile) {
          return
        }
        if (isInstanceOf(e.target, Element) && e.target.closest('button')) {
          return
        }
        onSelect(conversationId)
      }}
      onContextMenu={
        isMobile
          ? undefined
          : (e) => {
              if (
                isEditing ||
                !itemRef.current ||
                (isInstanceOf(e.target, Element) &&
                  e.target.closest('button, input'))
              ) {
                return
              }
              e.preventDefault()
              e.stopPropagation()
              onContextMenu?.(
                conversationId,
                itemRef.current,
                e.clientX,
                e.clientY,
              )
            }
      }
      {...longPressHandlers}
      onMouseEnter={() => onMouseEnter(conversationId)}
      onPointerLeave={() => {
        cancelPress()
        // 指针移出这一行，待确认的删除随之取消（见 useDeleteConfirmation）
        onMouseLeave(conversationId)
        if (isEditing || !itemRef.current) {
          return
        }
        const activeElement = itemRef.current.ownerDocument.activeElement
        if (
          isInstanceOf(activeElement, HTMLElement) &&
          itemRef.current.contains(activeElement)
        ) {
          activeElement.blur()
        }
      }}
      className={`yolo-chat-list-dropdown-item${isFocused ? ' selected' : ''}${
        isCurrent ? ' is-current' : ''
      }${
        isContextMenuOpen ? ' is-ctx-open' : ''
      }${isEditing ? ' is-editing' : ''}`}
      data-highlighted={isFocused ? 'true' : undefined}
    >
      {isEditing ? (
        <TitleInput
          value={editingTitle}
          disabled={isUpdatingTitle}
          onChange={setEditingTitle}
          onSubmit={(nextTitle) => onFinishEdit(conversationId, nextTitle)}
        />
      ) : (
        <div
          className={`yolo-chat-list-dropdown-item-title${
            isRetrying ? ' is-retrying' : ''
          }`}
        >
          <div className="yolo-chat-list-dropdown-item-title-group">
            {/* issue #567：中间截断保住尾部（如分支会话的 " (copy)"
                后缀），省略号两侧像素级贴合——原理与结构见
                useMiddleTruncatedTitle。ghost 承载完整标题、不可见，负责撑出
                容器宽度；display 绝对定位铺在同一盒子上，放测量拼好的
                `头…尾` 单段文本。title 属性放完整标题，作为原生 tooltip
                （本文件里 ChatRuntimeBadge/delete 按钮已有同样用法）。 */}
            <span
              className="yolo-chat-list-dropdown-item-title-text"
              title={resolvedTitle}
              ref={titleTextRef}
            >
              <span
                className="yolo-chat-list-dropdown-item-title-ghost"
                aria-hidden="true"
              >
                {resolvedTitle}
              </span>
              <span className="yolo-chat-list-dropdown-item-title-display">
                {truncatedTitle}
              </span>
            </span>
            {cliRuntimeId ? (
              <ChatRuntimeBadge runtimeId={cliRuntimeId} />
            ) : null}
          </div>
          {runSummary?.isActive ? (
            <span
              className={`yolo-chat-list-dropdown-item-status${
                runSummary.isWaitingApproval ? ' is-waiting' : ' is-running'
              }`}
              aria-label={
                runSummary.isWaitingApproval
                  ? 'Waiting approval'
                  : 'Conversation running'
              }
            />
          ) : null}
          {isRetrying && (
            <span
              className="yolo-chat-list-dropdown-item-title-skeleton"
              aria-hidden="true"
            />
          )}
        </div>
      )}
      {/*
       * 置顶态的静息标识。星标按钮只在 hover / 键盘高亮时显形，静息态得有人
       * 把「这条被置顶了」说出来。运行中的行让位给状态点：两者都落在行尾的
       * 同一个位置上，瞬时态优先。样式与定位见 popover.css 的 .pin-marker。
       */}
      {isPinned && canPin && !isEditing && !runSummary?.isActive ? (
        <span className="yolo-chat-list-pin-marker" aria-hidden="true">
          <Pin />
        </span>
      ) : null}
      <div
        className={`yolo-chat-list-dropdown-item-actions${
          isContextMenuOpen ? ' is-more-open' : ''
        }`}
        // issue #567：点到操作区不能选中会话。按钮之间的空隙命中的不是
        // <button>，条目的 onClick 判断不出来，在整个操作区入口拦一次 click，
        // 覆盖区内所有按钮和空隙。
        onClick={(e) => e.stopPropagation()}
      >
        {isEditing ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              if (isUpdatingTitle) {
                return
              }
              onFinishEdit(conversationId, editingTitle)
            }}
            className="clickable-icon yolo-chat-list-dropdown-item-icon"
            disabled={isUpdatingTitle}
            aria-label={t('common.save', 'Save')}
          >
            <Check />
          </button>
        ) : null}
        {/* 悬停只露 ⋯，其余操作都在它的菜单里，键盘快捷键照旧。Mod+Backspace
            按了第一下、等确认时，才在这里露出删除：没有菜单可以提示还要再按
            一下，也可以直接点它确认。 */}
        {!isMobile && !isEditing ? (
          <>
            {isConfirmingDelete && !isContextMenuOpen ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  onRequestDelete(conversationId)
                }}
                className="clickable-icon yolo-chat-list-dropdown-item-icon yolo-chat-list-delete-button is-confirming"
                aria-label={confirmDeleteLabel}
              >
                <Trash2 size={16} />
              </button>
            ) : null}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                onOpenMenu(conversationId, e.currentTarget)
              }}
              className={`clickable-icon yolo-chat-list-dropdown-item-icon yolo-chat-list-more-button${
                isContextMenuOpen ? ' is-open' : ''
              }`}
              aria-labelledby={moreActionsLabelId}
              aria-haspopup="menu"
              aria-expanded={isContextMenuOpen ? 'true' : 'false'}
            >
              <Ellipsis size={16} />
              <span id={moreActionsLabelId} className="yolo-sr-only">
                {t('sidebar.chatList.moreActions', 'More actions')}
              </span>
            </button>
          </>
        ) : null}
      </div>
    </li>
  )
})

function extractPromptContent(
  promptContent: string | ContentPart[] | null | undefined,
): string {
  if (!promptContent) return ''
  if (typeof promptContent === 'string') return promptContent
  return promptContent
    .map((part) => (part.type === 'text' ? part.text : ''))
    .join(' ')
}

function extractConversationText(messages: SerializedChatMessage[]): string {
  const text = messages
    .map((message) => {
      if (message.role === 'assistant') {
        return message.content ?? ''
      }
      if (message.role === 'user') {
        const editorText = message.content
          ? editorStateToPlainText(message.content)
          : ''
        const promptText = extractPromptContent(message.promptContent)
        return `${editorText} ${promptText}`.trim()
      }
      return ''
    })
    .filter(Boolean)
    .join(' ')
  return text.toLowerCase()
}

export type ChatHistoryListHandle = {
  /** 唤出搜索框并聚焦（侧边栏顶部的搜索按钮、「打开对话历史」命令）。 */
  focusSearch: () => void
}

/**
 * 对话历史列表，常驻在 YOLO Chat 侧边栏里。
 *
 * 它原本是头部「历史」按钮的弹出层，弹层「打开期间」的语义在这里换成了「交互
 * 期间」：指针在列表上或焦点在列表里。排序快照、键盘高亮只在交互期间生效，
 * 键盘 scope 只在焦点在列表里时压栈。
 */
export function ChatHistoryList({
  chatList,
  currentConversationId,
  runSummariesByConversationId,
  onSelect,
  onDelete,
  onUpdateTitle,
  onTogglePinned,
  onRetryTitle,
  onExportConversation,
  onIdleEscape,
  projects,
  onMoveToProject,
  sortable = false,
  onExclusiveViewChange,
  handleRef,
}: {
  chatList: ChatConversationMetadata[]
  currentConversationId: string
  runSummariesByConversationId: Map<string, AgentConversationRunSummary>
  onSelect: (conversationId: string) => void | Promise<void>
  onDelete: (conversationId: string) => void | Promise<void>
  onUpdateTitle: (
    conversationId: string,
    newTitle: string,
  ) => void | Promise<void>
  onTogglePinned: (conversationId: string) => void | Promise<void>
  onRetryTitle: (conversationId: string) => void | Promise<void>
  onExportConversation: (conversationId: string) => void | Promise<void>
  /**
   * Esc 无事可做（没在改名、没开搜索）时的去处。抽屉里用来关抽屉；不传则
   * 列表交出焦点。
   */
  onIdleEscape?: () => void
  /**
   * 项目。属于现有项目的对话在侧边栏项目区里列出，这里只在搜索时出现；
   * ⋯ 菜单提供「移到项目」。不传则不涉及项目。
   */
  projects?: readonly ChatProject[]
  onMoveToProject?: (
    conversationId: string,
    projectId: string | null,
  ) => unknown
  /**
   * 对话可以拖动排序、拖进项目（侧边栏里，见 useSidebarConversationSort）。
   * 只有用户对话、不在搜索时可以拖。
   */
  sortable?: boolean
  /** 列表进入 / 离开搜索结果或任务对话视图 */
  onExclusiveViewChange?: (exclusive: boolean) => void
  /**
   * 命令式入口：侧边栏和 `ChatRef.openChatHistory` 需要唤出搜索。用一次性
   * 回调 ref 而不是 `forwardRef`，因为测试把本组件当普通函数调用。
   */
  handleRef?: React.MutableRefObject<ChatHistoryListHandle | null>
}) {
  const { t } = useLanguage()
  const app = useApp()
  const chatManager = useChatManager()
  // 交互期间 = 指针在列表上 || 焦点在列表里 || 右键菜单开着（菜单 Portal
  // 在列表 DOM 之外，指针移上去不能算离开）。
  const [isPointerInside, setIsPointerInside] = useState(false)
  const [isFocusWithin, setIsFocusWithin] = useState(false)
  const [isSearchOpen, setIsSearchOpen] = useState(false)
  const [focusedConversationId, setFocusedConversationId] = useState<
    string | null
  >(null)
  const [scrollIntoViewConversationId, setScrollIntoViewConversationId] =
    useState<string | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [activeSection, setActiveSection] = useState<ChatHistorySection>('user')
  const [taskOriginFilter, setTaskOriginFilter] =
    useState<TaskOriginFilter>('all')
  const [showArchived, setShowArchived] = useState(false)
  const [isHoveringArchiveRow, setIsHoveringArchiveRow] = useState(false)
  const [updatingTitleIds, setUpdatingTitleIds] = useState<Set<string>>(
    new Set(),
  )
  const [contentMatches, setContentMatches] = useState<Set<string>>(new Set())
  const [retryingConversationIds, setRetryingConversationIds] = useState<
    Set<string>
  >(new Set())
  const [orderSnapshot, setOrderSnapshot] =
    useState<ChatListOrderSnapshot | null>(null)
  const [menu, setMenu] = useState<{
    conversationId: string
    anchor: ContextMenuAnchor
  } | null>(null)
  const activeMenuId = menu?.conversationId ?? null
  const activeMenuIdRef = useLatestRef(activeMenuId)
  const interacting = isPointerInside || isFocusWithin || activeMenuId !== null
  const rootRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const searchCacheRef = useRef<
    Map<string, { updatedAt: number; text: string }>
  >(new Map())
  const searchIdRef = useRef(0)
  // 焦点所在条目的位置，用于它被删除后把焦点继承给顶上来的那条
  const focusedIndexRef = useRef<number | null>(null)
  const isMobile = Platform.isMobileApp

  const deleteConversation = useCallback(
    (conversationId: string) => {
      void Promise.resolve(onDelete(conversationId)).catch((error) => {
        console.error('Failed to delete conversation', error)
      })
    },
    [onDelete],
  )

  // 行内删除按钮、菜单、Mod+Backspace 共用一份两步确认
  const {
    confirmingId: confirmingDeleteId,
    request: requestDelete,
    reset: resetDeleteConfirmation,
  } = useDeleteConfirmation(deleteConversation)

  // 有搜索词时搜索框必然在，收起搜索框总是连同清空搜索词一起做
  const isSearchVisible = isSearchOpen || searchQuery !== ''

  // 搜索结果和任务对话列表要占满侧边栏，侧边栏据此让出项目区
  useEffect(() => {
    onExclusiveViewChange?.(isSearchVisible || activeSection === 'task')
  }, [activeSection, isSearchVisible, onExclusiveViewChange])

  const normalizedQuery = useMemo(
    () => searchQuery.trim().toLowerCase(),
    [searchQuery],
  )

  const projectIds = useMemo(
    () => new Set((projects ?? []).map((project) => project.id)),
    [projects],
  )
  const userChatList = useMemo(
    () =>
      chatList.filter(
        (chat) =>
          getChatConversationOrigin(chat) === 'user' &&
          (normalizedQuery.length > 0 ||
            !chat.projectId ||
            !projectIds.has(chat.projectId)),
      ),
    [chatList, normalizedQuery, projectIds],
  )
  const taskChatList = useMemo(
    () => chatList.filter((chat) => getChatConversationOrigin(chat) !== 'user'),
    [chatList],
  )
  const taskOrigins = useMemo(
    () =>
      Array.from(
        new Set(
          taskChatList.map(
            (chat) => getChatConversationOrigin(chat) as TaskConversationOrigin,
          ),
        ),
      ),
    [taskChatList],
  )
  const sectionChatList = activeSection === 'user' ? userChatList : taskChatList
  const scopedChatList = useMemo(() => {
    if (activeSection === 'user') return userChatList
    if (taskOriginFilter === 'all') return taskChatList
    return taskChatList.filter(
      (chat) => getChatConversationOrigin(chat) === taskOriginFilter,
    )
  }, [activeSection, taskChatList, taskOriginFilter, userChatList])

  useEffect(() => {
    if (taskOriginFilter !== 'all' && !taskOrigins.includes(taskOriginFilter)) {
      setTaskOriginFilter('all')
    }
  }, [taskOriginFilter, taskOrigins])

  const untitledFallback = t('chat.untitledConversation', 'New chat')
  const getDisplayTitle = useCallback(
    (chat: ChatConversationMetadata) =>
      getConversationDisplayTitle(chat.title, untitledFallback),
    [untitledFallback],
  )

  const titleMatches = useMemo(() => {
    if (!normalizedQuery) return new Set<string>()
    const matches = new Set<string>()
    scopedChatList.forEach((chat) => {
      if (getDisplayTitle(chat).toLowerCase().includes(normalizedQuery)) {
        matches.add(chat.id)
      }
    })
    return matches
  }, [getDisplayTitle, normalizedQuery, scopedChatList])

  const pinnedSortedChatList = useMemo(
    () =>
      sortChatListForDisplay({
        chatList: sectionChatList,
        section: activeSection,
        orderSnapshot,
      }),
    [activeSection, orderSnapshot, sectionChatList],
  )

  const filteredChatList = useMemo(() => {
    if (!normalizedQuery) return scopedChatList
    return scopedChatList.filter(
      (chat) => titleMatches.has(chat.id) || contentMatches.has(chat.id),
    )
  }, [contentMatches, normalizedQuery, scopedChatList, titleMatches])

  const baseDisplayChatList = useMemo(() => {
    if (normalizedQuery) return filteredChatList
    return pinnedSortedChatList
  }, [filteredChatList, normalizedQuery, pinnedSortedChatList])

  const shouldUseArchive = normalizedQuery.length === 0

  const { activeChatList, archivedChatList } = useMemo(() => {
    return partitionChatHistory({
      chatList: baseDisplayChatList,
      currentConversationId,
      section: activeSection,
      originFilter: taskOriginFilter,
      useArchive: shouldUseArchive,
    })
  }, [
    activeSection,
    taskOriginFilter,
    baseDisplayChatList,
    currentConversationId,
    shouldUseArchive,
  ])

  const renderedChatList = useMemo(() => {
    if (!shouldUseArchive || !showArchived) return activeChatList
    return [...activeChatList, ...archivedChatList]
  }, [activeChatList, archivedChatList, shouldUseArchive, showArchived])

  // 搜索结果按相关性排，不分组
  const timeGroupStarts = useMemo(
    () =>
      normalizedQuery
        ? new Map<string, ChatHistoryTimeGroup>()
        : groupChatHistoryByTime({
            chatList: renderedChatList,
            section: activeSection,
            orderSnapshot,
            now: Date.now(),
          }),
    [activeSection, normalizedQuery, orderSnapshot, renderedChatList],
  )

  const displayChatIndexById = useMemo(() => {
    const map = new Map<string, number>()
    renderedChatList.forEach((chat, index) => {
      map.set(chat.id, index)
    })
    return map
  }, [renderedChatList])

  const clearContentMatches = useCallback(() => {
    setContentMatches((prev) => (prev.size === 0 ? prev : new Set()))
  }, [])

  // 交互结束：键盘高亮、行内展开、待确认删除这类瞬时态一并收起，排序回到
  // 实时 updatedAt。改名不在此列——改名时焦点在输入框里，交互不会结束。
  useEffect(() => {
    if (interacting) return
    setFocusedConversationId(null)
    focusedIndexRef.current = null
    setScrollIntoViewConversationId(null)
    setIsHoveringArchiveRow(false)
    setMenu(null)
    resetDeleteConfirmation()
    setOrderSnapshot(null)
  }, [interacting, resetDeleteConfirmation])

  /** 列表内部操作结束后焦点的落点：有搜索框就回搜索框，否则回列表根。 */
  const focusListHome = useCallback(() => {
    const target = searchInputRef.current ?? rootRef.current
    target?.focus({ preventScroll: true })
  }, [])

  const hideSearch = useCallback(() => {
    setSearchQuery('')
    setIsSearchOpen(false)
    clearContentMatches()
    rootRef.current?.focus({ preventScroll: true })
  }, [clearContentMatches])

  useEffect(() => {
    if (!handleRef) return
    handleRef.current = {
      focusSearch: () => {
        if (searchInputRef.current) {
          searchInputRef.current.focus()
          searchInputRef.current.select()
          return
        }
        setIsSearchOpen(true)
      },
    }
    return () => {
      handleRef.current = null
    }
  }, [handleRef])

  // 搜索框刚挂载时接住焦点（由 focusSearch 唤出）
  useEffect(() => {
    if (isSearchVisible) searchInputRef.current?.focus()
  }, [isSearchVisible])

  const openContextMenu = useCallback(
    (conversationId: string, anchor: ContextMenuAnchor) => {
      setFocusedConversationId(conversationId)
      setMenu({ conversationId, anchor })
    },
    [],
  )

  // ChatListItem 的 memo 契约要求回调 props 每帧引用稳定，但上游传入的动作
  // props（onSelect/onDelete/…）是 ChatHeader 每次渲染新建的内联闭包。这里
  // 用 useLatestRef 承接易变引用，处理器本体只创建一次，按 conversationId
  // 路由；对本组件状态的读取一律走 ref 或函数式 setState，避免 stale closure。
  const itemActionsRef = useLatestRef({
    onSelect,
    onTogglePinned,
    onRetryTitle,
    onExportConversation,
    onUpdateTitle,
    retryingConversationIds,
    updatingTitleIds,
    focusListHome,
  })

  const itemHandlers = useMemo(
    () => ({
      onMouseEnter: (conversationId: string) => {
        setFocusedConversationId(conversationId)
        setScrollIntoViewConversationId(null)
      },
      onMouseLeave: (conversationId: string) => {
        // 指针移出这一行就取消它的待确认（另一半是超时）
        resetDeleteConfirmation(conversationId)
      },
      onSelect: (conversationId: string) => {
        void Promise.resolve(
          itemActionsRef.current.onSelect(conversationId),
        ).catch((error) => {
          console.error('Failed to select conversation', error)
        })
      },
      onRequestDelete: requestDelete,
      onTogglePinned: (conversationId: string) => {
        void Promise.resolve(
          itemActionsRef.current.onTogglePinned(conversationId),
        ).catch((error) => {
          console.error('Failed to toggle pin', error)
        })
      },
      onRetryTitle: (conversationId: string) => {
        if (
          itemActionsRef.current.retryingConversationIds.has(conversationId)
        ) {
          return
        }
        const retryStartedAt = Date.now()
        setRetryingConversationIds((prev) => new Set(prev).add(conversationId))
        void Promise.resolve(
          itemActionsRef.current.onRetryTitle(conversationId),
        )
          .catch((error) => {
            console.error(
              'Failed to retry conversation title generation',
              error,
            )
          })
          .finally(() => {
            const elapsed = Date.now() - retryStartedAt
            const remaining = Math.max(0, 320 - elapsed)
            window.setTimeout(() => {
              setRetryingConversationIds((prev) => {
                if (!prev.has(conversationId)) {
                  return prev
                }
                const next = new Set(prev)
                next.delete(conversationId)
                return next
              })
            }, remaining)
          })
      },
      onExport: (conversationId: string) => {
        void Promise.resolve(
          itemActionsRef.current.onExportConversation(conversationId),
        ).catch((error) => {
          console.error('Failed to export conversation', error)
        })
      },
      onStartEdit: (conversationId: string) => {
        setEditingId(conversationId)
      },
      onFinishEdit: (conversationId: string, title: string) => {
        if (itemActionsRef.current.updatingTitleIds.has(conversationId)) {
          return
        }
        setUpdatingTitleIds((prev) => new Set(prev).add(conversationId))
        void Promise.resolve(
          itemActionsRef.current.onUpdateTitle(conversationId, title),
        )
          .then(() => {
            setEditingId(null)
            // issue #567：提交改名后把焦点送回列表，键盘链路（↑↓/
            // Enter/快捷键）不因为改名而在 <body> 上断掉——与 Esc 取消改名
            // 走的是同一个终点。
            itemActionsRef.current.focusListHome()
          })
          .catch((error) => {
            console.error('Failed to update conversation title', error)
          })
          .finally(() => {
            setUpdatingTitleIds((prev) => {
              if (!prev.has(conversationId)) {
                return prev
              }
              const next = new Set(prev)
              next.delete(conversationId)
              return next
            })
          })
      },
      // ⋯ 按钮与移动端长按共用：同一行再按一次 ⋯ 是收起
      onOpenMenu: (conversationId: string, cardEl: HTMLElement) => {
        if (activeMenuIdRef.current === conversationId) {
          setMenu(null)
          return
        }
        openContextMenu(conversationId, { element: cardEl })
      },
      onContextMenu: (
        conversationId: string,
        cardEl: HTMLElement,
        clientX: number,
        clientY: number,
      ) => {
        if (Platform.isMobileApp) {
          return
        }
        openContextMenu(conversationId, {
          element: cardEl,
          pointer: { x: clientX, y: clientY },
        })
      },
    }),
    [
      activeMenuIdRef,
      itemActionsRef,
      openContextMenu,
      requestDelete,
      resetDeleteConfirmation,
    ],
  )

  // 交互期间冻结排序：开始时给每个会话记下排序时间，期间新出现的会话补录一次，
  // 之后同样不再随运行状态换位——否则并行运行的会话会在指针底下反复换位。
  useEffect(() => {
    if (!interacting) return
    setOrderSnapshot((previous) => captureChatListOrder(chatList, previous))
  }, [chatList, interacting])

  useEffect(() => {
    if (!interacting) return
    if (renderedChatList.length === 0) {
      setFocusedConversationId(null)
      focusedIndexRef.current = null
      return
    }

    const currentFocusedIndex =
      focusedConversationId === null
        ? undefined
        : displayChatIndexById.get(focusedConversationId)
    if (currentFocusedIndex !== undefined) {
      focusedIndexRef.current = currentFocusedIndex
      return
    }

    if (!normalizedQuery) {
      // 焦点所在的会话消失了，通常是刚被删除。把焦点交给顶上来占据同一位置的
      // 那条，视线锚点才是连续的，也才能接着删下一条；否则焦点会跳去当前会话，
      // 而指针仍停在原处——鼠标没移动时浏览器不会补发 mouseenter，错位会一直挂着。
      const inheritedIndex = focusedIndexRef.current
      if (inheritedIndex !== null) {
        setFocusedConversationId(
          renderedChatList[
            Math.min(inheritedIndex, renderedChatList.length - 1)
          ]?.id ?? null,
        )
        setScrollIntoViewConversationId(null)
        return
      }
      setFocusedConversationId(
        displayChatIndexById.has(currentConversationId)
          ? currentConversationId
          : (renderedChatList[0]?.id ?? null),
      )
      setScrollIntoViewConversationId(null)
      return
    }

    // 搜索期间列表是整体换掉的，沿用旧索引没有意义，回到第一条结果
    setFocusedConversationId(renderedChatList[0]?.id ?? null)
    setScrollIntoViewConversationId(null)
  }, [
    currentConversationId,
    displayChatIndexById,
    focusedConversationId,
    normalizedQuery,
    interacting,
    renderedChatList,
  ])

  useEffect(() => {
    if (!normalizedQuery) {
      clearContentMatches()
      return
    }

    const currentSearchId = searchIdRef.current + 1
    searchIdRef.current = currentSearchId
    const timeoutId = window.setTimeout(() => {
      void (async () => {
        const nextMatches = new Set<string>()
        for (const chat of scopedChatList) {
          if (titleMatches.has(chat.id)) continue
          const cached = searchCacheRef.current.get(chat.id)
          if (cached && cached.updatedAt === chat.updatedAt) {
            if (cached.text.includes(normalizedQuery)) {
              nextMatches.add(chat.id)
            }
            continue
          }
          const conversation = await chatManager.findById(chat.id)
          if (!conversation) continue
          const text = extractConversationText(conversation.messages)
          searchCacheRef.current.set(chat.id, {
            updatedAt: chat.updatedAt,
            text,
          })
          if (text.includes(normalizedQuery)) {
            nextMatches.add(chat.id)
          }
          if (searchIdRef.current !== currentSearchId) {
            return
          }
        }
        if (searchIdRef.current === currentSearchId) {
          setContentMatches(nextMatches)
        }
      })()
    }, 160)

    return () => {
      window.clearTimeout(timeoutId)
      searchIdRef.current += 1
    }
  }, [
    chatManager,
    clearContentMatches,
    normalizedQuery,
    scopedChatList,
    titleMatches,
  ])

  const focusedIndex = useMemo(
    () =>
      focusedConversationId === null
        ? -1
        : (displayChatIndexById.get(focusedConversationId) ?? -1),
    [displayChatIndexById, focusedConversationId],
  )

  const activeMenuChat = useMemo(
    () => renderedChatList.find((chat) => chat.id === activeMenuId) ?? null,
    [activeMenuId, renderedChatList],
  )

  // issue #567：F2 改名走 editingId（与鼠标点铅笔同一条路径），取消用 Esc
  // （panel scope 的 Escape 绑定）、提交用 Enter（TitleInput 自带）——两条
  // 退出路径都要把焦点送回列表。
  const cancelEdit = useCallback(() => {
    setEditingId(null)
    focusListHome()
  }, [focusListHome])

  const panelKeyHandlersRef = useLatestRef({
    onEscape: () => {
      if (editingId !== null) {
        cancelEdit()
        return
      }
      if (isSearchVisible) {
        hideSearch()
        return
      }
      if (onIdleEscape) {
        onIdleEscape()
        return
      }
      // 列表交出焦点，scope 随之出栈
      const active = rootRef.current?.ownerDocument.activeElement
      if (isInstanceOf(active, HTMLElement)) active.blur()
    },
    // 改名输入框，或焦点停在列表里的按钮（归档开关、任务对话入口）上时，
    // Enter / 方向键归它们自己。
    shouldIgnoreListKeys: () => {
      if (editingId !== null) return true
      const active = rootRef.current?.ownerDocument.activeElement
      return isInstanceOf(active, HTMLElement) && active.tagName === 'BUTTON'
    },
    onNavigate: (direction: 'up' | 'down') => {
      if (renderedChatList.length === 0) return
      const nextIndex = computeNextHighlightedIndex(
        focusedIndex,
        direction,
        renderedChatList.length,
      )
      const nextConversationId = renderedChatList[nextIndex]?.id ?? null
      setFocusedConversationId(nextConversationId)
      setScrollIntoViewConversationId(nextConversationId)
    },
    onOpen: () => {
      const conversationId = focusedConversationId ?? renderedChatList[0]?.id
      if (!conversationId) return
      void Promise.resolve(onSelect(conversationId)).catch((error) => {
        console.error('Failed to select conversation from list', error)
      })
    },
    onDelete: () => {
      if (!focusedConversationId) return
      itemHandlers.onRequestDelete(focusedConversationId)
    },
    onTogglePin: () => {
      if (!focusedConversationId || activeSection !== 'user') return
      itemHandlers.onTogglePinned(focusedConversationId)
    },
    onRename: () => {
      if (!focusedConversationId) return
      itemHandlers.onStartEdit(focusedConversationId)
    },
  })

  // 菜单要压在它上面；焦点进菜单时它才出现，所以是 state（见 ContextMenu）
  const [panelScope, setPanelScope] = useState<Scope | null>(null)

  // 焦点在列表里期间把快捷键挂到 Obsidian keymap scope 上，而不是搜索框的
  // React onKeyDown。popout 窗口里宿主会在捕获层消费 Ctrl/Cmd 组合键，
  // DOM 监听根本收不到；scope 跨窗口有效（issue #567，pjeby）。
  useEffect(() => {
    if (!isFocusWithin) return
    const scope = new Scope(app.keymap.scope)
    registerChatListPanelKeys(scope, {
      onEscape: () => panelKeyHandlersRef.current.onEscape(),
      shouldIgnoreListKeys: () =>
        panelKeyHandlersRef.current.shouldIgnoreListKeys(),
      onNavigate: (direction) =>
        panelKeyHandlersRef.current.onNavigate(direction),
      onOpen: () => panelKeyHandlersRef.current.onOpen(),
      onDelete: () => panelKeyHandlersRef.current.onDelete(),
      onTogglePin: () => panelKeyHandlersRef.current.onTogglePin(),
      onRename: () => panelKeyHandlersRef.current.onRename(),
    })
    app.keymap.pushScope(scope)
    setPanelScope(scope)
    return () => {
      app.keymap.popScope(scope)
      setPanelScope(null)
    }
  }, [app, isFocusWithin, panelKeyHandlersRef])

  // 搜索框只拦「未注册给 scope 的键」的冒泡，避免打字漏到宿主热键。
  // 已注册的快捷键（含 Escape）不 stopPropagation，让 keymap 能在捕获/
  // 冒泡阶段收到。动作本身由 panel scope 执行，这里不再 dispatch，否则
  // 主窗口会触发两次。
  const handleSearchInputKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === 'Escape') return
      if (resolveChatListSearchKeyboardAction(e, Platform.isMacOS)) return
      e.stopPropagation()
    },
    [],
  )

  const groupLabels: Record<ChatHistoryTimeGroup, string> = {
    pinned: t('sidebar.chatList.groups.pinned', 'Pinned'),
    conversations: t('sidebar.chatList.groups.conversations', 'Chats'),
    today: t('sidebar.chatList.groups.today', 'Today'),
    yesterday: t('sidebar.chatList.groups.yesterday', 'Yesterday'),
    week: t('sidebar.chatList.groups.week', 'Previous 7 days'),
    month: t('sidebar.chatList.groups.month', 'Previous 30 days'),
    older: t('sidebar.chatList.groups.older', 'Older'),
  }

  const closeMenus = () => {
    setMenu(null)
    resetDeleteConfirmation()
  }

  // 任务对话按时间排、不进项目；搜索结果不是列表本来的顺序，都不能拖
  const canSort =
    sortable && activeSection === 'user' && normalizedQuery.length === 0

  const switchSection = (section: ChatHistorySection) => {
    setActiveSection(section)
    setShowArchived(false)
    closeMenus()
  }

  return (
    <div
      ref={rootRef}
      className="yolo-chat-history"
      tabIndex={-1}
      onPointerEnter={() => setIsPointerInside(true)}
      onPointerLeave={() => setIsPointerInside(false)}
      onFocus={() => setIsFocusWithin(true)}
      onBlur={(e) => {
        const next = e.relatedTarget
        if (isInstanceOf(next, Node) && e.currentTarget.contains(next)) return
        setIsFocusWithin(false)
      }}
    >
      {isSearchVisible ? (
        <div className="yolo-chat-list-search">
          <div className="yolo-chat-list-search-field">
            <Search size={13} className="yolo-chat-list-search-icon" />
            <input
              ref={searchInputRef}
              type="search"
              value={searchQuery}
              placeholder={t(
                'sidebar.chatList.searchPlaceholder',
                'Search conversations',
              )}
              aria-label={t(
                'sidebar.chatList.searchPlaceholder',
                'Search conversations',
              )}
              className="yolo-chat-list-search-input"
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={handleSearchInputKeyDown}
            />
          </div>
        </div>
      ) : null}
      {activeSection === 'task' ? (
        <div className="yolo-chat-history-task-header">
          <button
            type="button"
            className="yolo-chat-history-back"
            onClick={() => switchSection('user')}
          >
            <ChevronLeft size={14} />
            <span>
              {t('sidebar.chatList.taskConversations', 'Task conversations')}
            </span>
          </button>
          {taskOrigins.length > 1 ? (
            <div
              className="yolo-chat-list-origin-filters"
              aria-label={t(
                'sidebar.chatList.taskConversationSources',
                'Task conversation sources',
              )}
            >
              <button
                type="button"
                className={`yolo-chat-list-origin-filter${
                  taskOriginFilter === 'all' ? ' is-active' : ''
                }`}
                aria-pressed={taskOriginFilter === 'all'}
                onClick={() => {
                  setTaskOriginFilter('all')
                  setShowArchived(false)
                }}
              >
                {t('sidebar.chatList.allSources', 'All')}
              </button>
              {taskOrigins.map((origin) => (
                <button
                  key={origin}
                  type="button"
                  className={`yolo-chat-list-origin-filter${
                    taskOriginFilter === origin ? ' is-active' : ''
                  }`}
                  aria-pressed={taskOriginFilter === origin}
                  onClick={() => {
                    setTaskOriginFilter(origin)
                    setShowArchived(false)
                  }}
                >
                  {origin === 'external-agent'
                    ? t('sidebar.chatList.externalAgent', 'External Agent')
                    : origin}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
      <ul ref={listRef} className="yolo-chat-history-list">
        {scopedChatList.length === 0 ? (
          <li className="yolo-chat-list-dropdown-empty">
            {activeSection === 'user'
              ? t('sidebar.chatList.empty', 'No conversations')
              : t(
                  'sidebar.chatList.noTaskConversations',
                  'No task conversations',
                )}
          </li>
        ) : filteredChatList.length === 0 ? (
          <li className="yolo-chat-list-dropdown-empty">
            {t('common.noResults', 'No matches found')}
          </li>
        ) : (
          <>
            {renderedChatList.flatMap((chat) => {
              const group = timeGroupStarts.get(chat.id)
              const row = (
                <ChatListItem
                  key={chat.id}
                  title={chat.title}
                  displayTitle={getDisplayTitle(chat)}
                  cliRuntimeId={chat.cliSession?.runtimeId}
                  runSummary={runSummariesByConversationId.get(chat.id)}
                  isCurrent={chat.id === currentConversationId}
                  isFocused={
                    interacting &&
                    focusedConversationId === chat.id &&
                    !isHoveringArchiveRow &&
                    activeMenuId === null
                  }
                  shouldScrollIntoView={
                    scrollIntoViewConversationId === chat.id
                  }
                  isEditing={editingId === chat.id}
                  isUpdatingTitle={updatingTitleIds.has(chat.id)}
                  isPinned={Boolean(chat.isPinned)}
                  canPin={activeSection === 'user'}
                  isRetrying={retryingConversationIds.has(chat.id)}
                  isConfirmingDelete={confirmingDeleteId === chat.id}
                  isContextMenuOpen={activeMenuId === chat.id}
                  isMobile={isMobile}
                  conversationId={chat.id}
                  onMouseEnter={itemHandlers.onMouseEnter}
                  onMouseLeave={itemHandlers.onMouseLeave}
                  onSelect={itemHandlers.onSelect}
                  onRequestDelete={itemHandlers.onRequestDelete}
                  onFinishEdit={itemHandlers.onFinishEdit}
                  onOpenMenu={itemHandlers.onOpenMenu}
                  onContextMenu={itemHandlers.onContextMenu}
                  sortGroup={
                    canSort
                      ? chat.isPinned
                        ? 'pinned'
                        : 'conversations'
                      : undefined
                  }
                />
              )
              if (!group) return [row]
              // 按分组取 key：首行换了人（拖到顶上、删掉首行、置顶）时标题
              // 还是同一个元素
              return [
                <li
                  key={`group-${group}`}
                  className="yolo-chat-history-group"
                  {...{ [HISTORY_GROUP_ATTRIBUTE]: group }}
                  aria-hidden="true"
                >
                  {groupLabels[group]}
                </li>,
                row,
              ]
            })}
            {shouldUseArchive && archivedChatList.length > 0 && (
              <li
                className="yolo-chat-list-dropdown-archive-row"
                // 折叠着更早的对话时这个列表是满的：拖进来的对话会把最后一个
                // 挤进折叠里（见 useSidebarConversationSort）
                {...(showArchived
                  ? undefined
                  : { [SORT_CAPPED_ATTRIBUTE]: 'conversations' })}
                onMouseEnter={() => {
                  setIsHoveringArchiveRow(true)
                }}
                onMouseLeave={() => {
                  setIsHoveringArchiveRow(false)
                }}
              >
                <button
                  type="button"
                  className="yolo-chat-list-dropdown-archive-toggle"
                  aria-expanded={showArchived}
                  onClick={() => {
                    setShowArchived((prev) => !prev)
                  }}
                >
                  <span className="yolo-chat-list-dropdown-archive-toggle-label">
                    {showArchived
                      ? t('sidebar.chatList.hideArchived', 'Hide archived')
                      : `${t('sidebar.chatList.archived', 'Archived')} (${archivedChatList.length})`}
                  </span>
                </button>
              </li>
            )}
          </>
        )}
        {activeSection === 'user' &&
        !normalizedQuery &&
        taskChatList.length > 0 ? (
          <li className="yolo-chat-history-task-entry">
            <button type="button" onClick={() => switchSection('task')}>
              <span>
                {t('sidebar.chatList.taskConversations', 'Task conversations')}
              </span>
              <span className="yolo-chat-list-section-count">
                {taskChatList.length}
              </span>
              <ChevronRight size={14} />
            </button>
          </li>
        ) : null}
      </ul>
      {isSearchVisible && !Platform.isMobile ? (
        <ChatListKeyboardLegend />
      ) : null}
      {activeMenuChat && menu ? (
        <ConversationMenu
          key={activeMenuChat.id}
          conversation={activeMenuChat}
          anchor={menu.anchor}
          parentScope={panelScope}
          onClose={(reason) => {
            setMenu(null)
            // 焦点回到搜索框或列表根，而不是右键那一行。焦点停在行上的话，
            // :focus-within 会让它一直显示选中，再悬停 / 方向键就会出现两条
            // 同时高亮（pjeby 在 #567 里报的 phantom selection）。
            if (reason === 'escape') focusListHome()
          }}
          onTogglePinned={
            activeSection === 'user'
              ? () => itemHandlers.onTogglePinned(activeMenuChat.id)
              : undefined
          }
          onRename={() => itemHandlers.onStartEdit(activeMenuChat.id)}
          projects={projects}
          onMoveToProject={
            activeSection === 'user' && onMoveToProject
              ? (projectId) =>
                  void onMoveToProject(activeMenuChat.id, projectId)
              : undefined
          }
          retryingTitle={retryingConversationIds.has(activeMenuChat.id)}
          onRetryTitle={() => itemHandlers.onRetryTitle(activeMenuChat.id)}
          onExport={() => itemHandlers.onExport(activeMenuChat.id)}
          confirmingDelete={confirmingDeleteId === activeMenuChat.id}
          onRequestDelete={() =>
            itemHandlers.onRequestDelete(activeMenuChat.id)
          }
        />
      ) : null}
    </div>
  )
}
