import { ChevronDown, PanelLeft, SquarePen } from 'lucide-react'
import { Platform, Scope } from 'obsidian'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'

import { useApp } from '../../../contexts/app-context'
import { useLanguage } from '../../../contexts/language-context'
import type { AgentConversationRunSummary } from '../../../core/agent/service'
import type { CliRuntimeScope } from '../../../core/cli-runtime'
import type { ChatConversationMetadata } from '../../../database/json/chat/types'
import type { ConversationPlacement } from '../../../hooks/useChatHistory'
import type { ChatProject } from '../../../types/project.types'
import { AgentPicker } from '../agent-picker/AgentPicker'
import type { AgentRef } from '../agent-picker/agentRef'
import { ChatHistoryList } from '../ChatHistoryList'
import type { ConversationActions } from '../useConversationMenu'

import { PinnedAgents } from './PinnedAgents'
import { DROP_HISTORY_ATTRIBUTE, animateListChange } from './sidebarListMotion'
import { RailProjects, SidebarProjects } from './SidebarProjects'
import { SidebarSearch } from './SidebarSearch'
import {
  SIDEBAR_FADE_ATTRIBUTE,
  SIDEBAR_ITEM_ATTRIBUTE,
  playSearchShift,
} from './sidebarToggleMotion'
import type {
  ChatSidebarLayout,
  ChatSidebarResizeHandleProps,
} from './useChatSidebarLayout'
import { useSidebarConversationSort } from './useSidebarConversationSort'

export type ChatSidebarHandle = {
  /** 让侧边栏可见（展开窄轨 / 打开抽屉）并唤出历史搜索。 */
  openSearch: () => void
}

type ChatSidebarProps = {
  layout: ChatSidebarLayout
  drawerOpen: boolean
  onCloseDrawer: () => void
  onToggle: () => void
  /** 侧边栏元素挂上 / 卸下时回调，宽度由布局 hook 直接写在元素上 */
  registerSidebar: (element: HTMLElement | null) => void
  /** 常驻列、抽屉右边缘的拖拽把手，拖动调整宽度 */
  resizeHandleProps: ChatSidebarResizeHandleProps
  onNewChat: () => void
  /** 新对话菜单、钉住的 Agent：用指定的 Agent 开新对话 */
  onNewChatWithAgent: (ref: AgentRef) => void
  /** CLI 运行时可用时才传 */
  cliRuntimeScope: CliRuntimeScope | undefined
  chatList: ChatConversationMetadata[]
  currentConversationId: string
  runSummariesByConversationId: Map<string, AgentConversationRunSummary>
  onSelectConversation: (conversationId: string) => void | Promise<void>
  conversationActions: ConversationActions
  onTogglePinned: (conversationId: string) => void | Promise<void>
  projects: readonly ChatProject[] | undefined
  /** 当前对话所属的项目 */
  currentProjectId: string | undefined
  onOpenProject: (project: ChatProject) => void
  /** 不传项目表示新建 */
  onOpenProjectSettings: (project?: ChatProject) => void
  onDeleteProject: (project: ChatProject) => void
  /** 拖动对话后写下它的新位置（所属项目、是否置顶、排序） */
  onPlaceConversation: (
    conversationId: string,
    placement: ConversationPlacement,
  ) => unknown
  handleRef: React.MutableRefObject<ChatSidebarHandle | null>
}

/**
 * YOLO Chat 的左侧边栏：标题、新对话、对话历史。
 *
 * 三种形态由 `useChatSidebarLayout` 按对话外壳宽度决定：宽时常驻一列（可收成
 * 窄轨），窄时隐藏、以抽屉盖在对话上。抽屉关着时组件仍然挂载，只是移出视野并
 * 设为 inert，搜索词、展开的分组等状态在开合之间保留。
 */
export function ChatSidebar({
  layout,
  drawerOpen,
  onCloseDrawer,
  onToggle,
  registerSidebar,
  resizeHandleProps,
  onNewChat,
  onNewChatWithAgent,
  cliRuntimeScope,
  chatList,
  currentConversationId,
  runSummariesByConversationId,
  onSelectConversation,
  conversationActions,
  onTogglePinned,
  projects,
  currentProjectId,
  onOpenProject,
  onOpenProjectSettings,
  onDeleteProject,
  onPlaceConversation,
  handleRef,
}: ChatSidebarProps) {
  const { t } = useLanguage()
  const app = useApp()
  const asideRef = useRef<HTMLElement | null>(null)
  const setAside = useCallback(
    (element: HTMLElement | null) => {
      asideRef.current = element
      registerSidebar(element)
    },
    [registerSidebar],
  )
  // 历史列表在显示任务对话时占满滚动区，项目区让开
  const [taskView, setTaskView] = useState(false)
  const actionsRef = useRef<HTMLDivElement>(null)
  // 对话的拖动排序挂在滚动区上，行和放下目标都在里面
  const [scrollElement, setScrollElement] = useState<HTMLElement | null>(null)
  const [expandedProjectIds, setExpandedProjectIds] = useState<
    ReadonlySet<string>
  >(() => new Set(currentProjectId ? [currentProjectId] : []))
  const setProjectExpanded = useCallback(
    (projectId: string, expanded: boolean) => {
      setExpandedProjectIds((current) => {
        if (current.has(projectId) === expanded) return current
        const next = new Set(current)
        if (expanded) next.add(projectId)
        else next.delete(projectId)
        return next
      })
    },
    [],
  )
  useSidebarConversationSort({
    app,
    scrollElement,
    chatList,
    projects: projects ?? [],
    onPlace: onPlaceConversation,
    onExpandProject: (projectId) => setProjectExpanded(projectId, true),
    pinSlotLabel: t('sidebar.chatList.dropToPin', 'Drop here to pin'),
    pinTitleLabel: t('sidebar.chatList.groups.pinned', 'Pinned'),
  })
  // 会让对话换位置、离开列表的动作，列表的变化带动画
  const animatedActions: ConversationActions = {
    ...conversationActions,
    onMoveToProject: (conversationId, projectId) =>
      animateListChange(scrollElement, conversationId, () =>
        conversationActions.onMoveToProject(conversationId, projectId),
      ),
    onDeleteConversation: (conversationId) =>
      animateListChange(scrollElement, conversationId, () =>
        conversationActions.onDeleteConversation(conversationId),
      ),
  }
  const isDrawer = layout === 'drawer'
  const isRail = layout === 'rail'
  const isHidden = isDrawer && !drawerOpen

  // inert 没有进 React 18 的 props 类型，直接写 DOM 属性。关着的抽屉不可聚焦、
  // 不进 Tab 顺序，也不会被读屏读到。
  useEffect(() => {
    if (asideRef.current) asideRef.current.inert = isHidden
  }, [isHidden])

  // 抽屉打开期间 Esc 关抽屉。列表自己的 scope（焦点在列表里时）压在它上面，
  // 先处理改名取消、收起搜索，无事可做时同样回调到这里。
  useEffect(() => {
    if (!isDrawer || !drawerOpen) return
    const scope = new Scope(app.keymap.scope)
    scope.register([], 'Escape', () => {
      onCloseDrawer()
      return false
    })
    app.keymap.pushScope(scope)
    return () => app.keymap.popScope(scope)
  }, [app, drawerOpen, isDrawer, onCloseDrawer])

  // 搜索：打开后搜索框接住焦点，打了字列表才变成结果
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [searchFocused, setSearchFocused] = useState(false)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const searching = searchQuery.trim() !== ''
  /** 打字之前列表滚到了哪，退出搜索时回到那里 */
  const scrollBeforeSearchRef = useRef(0)

  const openSearch = () => {
    if (isRail || isHidden) onToggle()
    setSearchOpen(true)
    searchInputRef.current?.focus({ preventScroll: true })
    searchInputRef.current?.select()
  }
  const changeSearchQuery = (query: string) => {
    if (!searching && scrollElement) {
      scrollBeforeSearchRef.current = scrollElement.scrollTop
    }
    setSearchQuery(query)
  }
  const closeSearch = useCallback(() => {
    setSearchOpen(false)
    setSearchQuery('')
  }, [])
  /** Esc、✕ */
  const dismissSearch = () => {
    closeSearch()
    searchInputRef.current?.blur()
  }

  // 刚从窄轨展开、抽屉刚打开时，openSearch 那一刻搜索框还不在或不可聚焦
  useEffect(() => {
    if (searchOpen) searchInputRef.current?.focus({ preventScroll: true })
  }, [searchOpen])
  useEffect(() => {
    if (isRail || isHidden) closeSearch()
  }, [closeSearch, isHidden, isRail])

  const wasSearchingRef = useRef(searching)
  useLayoutEffect(() => {
    if (wasSearchingRef.current === searching) return
    wasSearchingRef.current = searching
    if (!scrollElement) return
    if (!searching)
      scrollElement.scrollTo({ top: scrollBeforeSearchRef.current })
    if (actionsRef.current) {
      playSearchShift(scrollElement, actionsRef.current, searching)
    }
  }, [scrollElement, searching])
  // 换了搜索词，从第一条结果看起
  useLayoutEffect(() => {
    if (searching) scrollElement?.scrollTo({ top: 0 })
  }, [scrollElement, searchQuery, searching])

  handleRef.current = { openSearch }

  const closeIfDrawer = () => {
    if (isDrawer) onCloseDrawer()
  }

  const newChatLabel = t('chat.newChat', 'New chat')

  return (
    <>
      {isDrawer ? (
        <div
          className={`yolo-chat-sidebar-scrim${drawerOpen ? ' is-open' : ''}`}
          aria-hidden="true"
          onClick={onCloseDrawer}
        />
      ) : null}
      <aside
        ref={setAside}
        className={`yolo-chat-sidebar yolo-chat-sidebar--${layout}${
          drawerOpen ? ' is-open' : ''
        }`}
      >
        {/* 面板始终是常驻列那么宽，窄轨只露出它的左边一条 */}
        <div className="yolo-chat-sidebar-panel">
          <div
            className={`yolo-chat-sidebar-header${
              searchOpen ? ' is-searching' : ''
            }`}
          >
            <span
              className="yolo-chat-sidebar-title"
              {...{ [SIDEBAR_FADE_ATTRIBUTE]: 'title' }}
            >
              {t('sidebar.chatSidebar.title', 'YOLO')}
            </span>
            {/* 窄轨里没有搜索：搜索的结果在展开的列表里，展开了再搜（「打开
                聊天历史」命令也是先展开） */}
            {isRail ? null : (
              <SidebarSearch
                open={searchOpen}
                query={searchQuery}
                inputRef={searchInputRef}
                onOpen={openSearch}
                onClose={dismissSearch}
                onQueryChange={changeSearchQuery}
                onFocusChange={setSearchFocused}
              />
            )}
            <button
              type="button"
              className="clickable-icon"
              aria-label={
                isRail
                  ? t('sidebar.chatSidebar.expand', 'Expand sidebar')
                  : isDrawer
                    ? t('sidebar.chatSidebar.close', 'Close sidebar')
                    : t('sidebar.chatSidebar.collapse', 'Collapse sidebar')
              }
              onClick={isDrawer ? onCloseDrawer : onToggle}
              {...{ [SIDEBAR_ITEM_ATTRIBUTE]: 'toggle' }}
            >
              <PanelLeft size={16} />
            </button>
          </div>
          <div
            ref={actionsRef}
            className={`yolo-chat-sidebar-actions${
              searching ? ' is-away' : ''
            }`}
          >
            <div className="yolo-chat-sidebar-new-chat">
              <button
                type="button"
                className="yolo-chat-sidebar-new-chat-main"
                aria-label={isRail ? newChatLabel : undefined}
                onClick={() => {
                  onNewChat()
                  closeIfDrawer()
                }}
              >
                <SquarePen size={16} />
                <span className="yolo-chat-sidebar-new-chat-label">
                  {newChatLabel}
                </span>
              </button>
              <AgentPicker
                onPick={(ref) => {
                  onNewChatWithAgent(ref)
                  closeIfDrawer()
                }}
                cliRuntimeScope={cliRuntimeScope}
                triggerClassName="yolo-chat-sidebar-new-chat-menu"
                triggerLabel={t(
                  'chat.agentPicker.newChatWithAgent',
                  'New chat with an agent',
                )}
                triggerContent={<ChevronDown size={14} />}
              />
            </div>
            <PinnedAgents
              cliRuntimeScope={cliRuntimeScope}
              compact={isRail}
              onStart={(ref) => {
                onNewChatWithAgent(ref)
                closeIfDrawer()
              }}
            />
            {isRail ? (
              <RailProjects
                projects={projects ?? []}
                chatList={chatList}
                currentProjectId={currentProjectId}
                runSummariesByConversationId={runSummariesByConversationId}
                onOpenProject={(project) => {
                  // 和项目行尾的新对话一样：接下来的新对话列在这个项目里，
                  // 展开侧边栏时看得见
                  setProjectExpanded(project.id, true)
                  onOpenProject(project)
                }}
              />
            ) : null}
          </div>
          <div
            ref={setScrollElement}
            className="yolo-chat-sidebar-scroll yolo-scrollbar-autohide"
            {...{ [SIDEBAR_FADE_ATTRIBUTE]: 'list' }}
          >
            {searching || taskView ? null : (
              <SidebarProjects
                projects={projects ?? []}
                chatList={chatList}
                currentConversationId={currentConversationId}
                currentProjectId={currentProjectId}
                expandedIds={expandedProjectIds}
                onSetExpanded={setProjectExpanded}
                runSummariesByConversationId={runSummariesByConversationId}
                onOpenProject={(project) => {
                  onOpenProject(project)
                  closeIfDrawer()
                }}
                onOpenProjectSettings={onOpenProjectSettings}
                onDeleteProject={onDeleteProject}
                onCreateProject={() => onOpenProjectSettings()}
                conversationActions={animatedActions}
                isRail={isRail}
                onSelectConversation={(conversationId) => {
                  closeIfDrawer()
                  if (conversationId === currentConversationId) return
                  void onSelectConversation(conversationId)
                }}
              />
            )}
            {/* 置顶和其余对话两个列表的范围，见 useSidebarConversationSort */}
            <div {...{ [DROP_HISTORY_ATTRIBUTE]: '' }}>
              <ChatHistoryList
                chatList={chatList}
                projects={projects}
                onMoveToProject={animatedActions.onMoveToProject}
                sortable
                onTaskViewChange={setTaskView}
                currentConversationId={currentConversationId}
                runSummariesByConversationId={runSummariesByConversationId}
                onSelect={(conversationId) => {
                  closeIfDrawer()
                  if (conversationId === currentConversationId) return
                  return onSelectConversation(conversationId)
                }}
                onDelete={animatedActions.onDeleteConversation}
                onUpdateTitle={conversationActions.onUpdateTitle}
                onTogglePinned={(conversationId) =>
                  animateListChange(scrollElement, conversationId, () =>
                    onTogglePinned(conversationId),
                  )
                }
                onRetryTitle={conversationActions.onRetryTitle}
                onExportConversation={conversationActions.onExportConversation}
                onIdleEscape={isDrawer ? onCloseDrawer : undefined}
                search={
                  searchOpen
                    ? {
                        query: searchQuery,
                        focused: searchFocused,
                        inputRef: searchInputRef,
                        close: dismissSearch,
                      }
                    : null
                }
              />
            </div>
          </div>
        </div>
        {layout === 'column' || (isDrawer && !Platform.isMobile) ? (
          <div
            className="yolo-chat-sidebar-resize-handle"
            role="separator"
            aria-orientation="vertical"
            {...resizeHandleProps}
          />
        ) : null}
      </aside>
    </>
  )
}
