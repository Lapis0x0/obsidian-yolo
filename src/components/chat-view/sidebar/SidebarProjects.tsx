import { Ellipsis, Plus, Settings2, SquarePen, Trash2 } from 'lucide-react'
import { Platform } from 'obsidian'
import { useId, useMemo, useRef, useState } from 'react'

import { useLanguage } from '../../../contexts/language-context'
import type { AgentConversationRunSummary } from '../../../core/agent/service'
import type { ChatConversationMetadata } from '../../../database/json/chat/types'
import type { ChatProject } from '../../../types/project.types'
import { getConversationDisplayTitle } from '../../../utils/chat/conversationTitle'
import { ObsidianIcon } from '../../common/ObsidianIcon'
import { selectProjectConversations } from '../chat-history-list'
import { ChatRuntimeBadge } from '../ChatHistoryList'
import {
  ContextMenu,
  type ContextMenuAnchor,
  ContextMenuItem,
} from '../ContextMenu'
import { ConversationMenu } from '../ConversationMenu'
import { PROJECT_ICONS, projectColorStyle } from '../projects/projectAppearance'
import { TitleEditor } from '../TitleEditor'
import { useDeleteConfirmation } from '../useDeleteConfirmation'
import { useLongPress } from '../useLongPress'

import { useProjectCardDisclosure } from './useProjectCardDisclosure'
import {
  DROP_PROJECT_ATTRIBUTE,
  PROJECT_PEEK_CLASS,
  SORT_CAPPED_ATTRIBUTE,
  projectSortGroup,
  sortableRowAttributes,
} from './useSidebarConversationSort'

/**
 * 展开一个项目时先列出的对话数，其余的由最后一行「再显示 N 个」就地展开，
 * 每点一次最多再列出 EXPANDED_CONVERSATION_STEP 个，免得对话很多的项目
 * 一下子铺满侧边栏。侧边栏承担排序，看得到才拖得动，所以展开在侧边栏里
 * 而不是跳到项目主页。
 */
const EXPANDED_CONVERSATION_LIMIT = 5
const EXPANDED_CONVERSATION_STEP = 10

type RunState = 'running' | 'waiting' | null

const getRunState = (
  summary: AgentConversationRunSummary | undefined,
): RunState => {
  if (!summary?.isActive) return null
  return summary.isWaitingApproval ? 'waiting' : 'running'
}

function RunDot({ state }: { state: RunState }) {
  const { t } = useLanguage()
  if (!state) return null
  const label =
    state === 'waiting'
      ? t('chat.projects.waiting', 'Waiting for you')
      : t('chat.projects.running', 'Running')
  return (
    <span className={`yolo-chat-run-dot is-${state}`} title={label}>
      <span className="yolo-sr-only">{label}</span>
    </span>
  )
}

/** 打开着的菜单：某个项目的 ⋯，或项目里某条对话的 */
type OpenMenu =
  | { kind: 'project'; project: ChatProject; anchor: ContextMenuAnchor }
  | {
      kind: 'conversation'
      conversationId: string
      anchor: ContextMenuAnchor
    }

type SidebarProjectsProps = {
  projects: readonly ChatProject[]
  chatList: readonly ChatConversationMetadata[]
  currentConversationId: string
  currentProjectId: string | undefined
  /** 展开的项目。由侧边栏持有：把对话拖进折叠的项目时也要展开它 */
  expandedIds: ReadonlySet<string>
  onSetExpanded: (projectId: string, expanded: boolean) => void
  runSummariesByConversationId: Map<string, AgentConversationRunSummary>
  /** 进入项目主页（项目里的一个新对话） */
  onOpenProject: (project: ChatProject) => void
  onOpenProjectSettings: (project: ChatProject) => void
  onDeleteProject: (project: ChatProject) => void
  /** 新建项目 */
  onCreateProject: () => void
  onSelectConversation: (conversationId: string) => void
  onMoveToProject: (conversationId: string, projectId: string | null) => unknown
  onDeleteConversation: (conversationId: string) => void | Promise<void>
  onUpdateTitle: (
    conversationId: string,
    newTitle: string,
  ) => void | Promise<void>
  onRetryTitle: (conversationId: string) => void | Promise<void>
  onExportConversation: (conversationId: string) => void | Promise<void>
}

/**
 * 侧边栏的「项目」区。点项目行只展开、收起；行尾悬停露出 ⋯（项目设定、删除）
 * 和新对话，新对话进入项目主页。行尾平时显示对话数，有对话在运行或等你确认时
 * 换成状态点。
 *
 * 对话可以从下面的列表拖进项目，也可以在项目里拖动排序，见
 * useSidebarConversationSort。
 */
export function SidebarProjects({
  projects,
  chatList,
  currentConversationId,
  currentProjectId,
  expandedIds,
  onSetExpanded,
  runSummariesByConversationId,
  onOpenProject,
  onOpenProjectSettings,
  onDeleteProject,
  onCreateProject,
  onSelectConversation,
  onMoveToProject,
  onDeleteConversation,
  onUpdateTitle,
  onRetryTitle,
  onExportConversation,
}: SidebarProjectsProps) {
  const { t } = useLanguage()
  const [menu, setMenu] = useState<OpenMenu | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [retryingIds, setRetryingIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  )
  const run = (action: () => unknown, failure: string) => {
    void Promise.resolve(action()).catch((error: unknown) => {
      console.error(failure, error)
    })
  }
  const deletion = useDeleteConfirmation((conversationId) =>
    run(
      () => onDeleteConversation(conversationId),
      'Failed to delete conversation',
    ),
  )
  const closeMenu = () => {
    setMenu(null)
    deletion.reset()
  }
  const retryTitle = (conversationId: string) => {
    setRetryingIds((current) => new Set(current).add(conversationId))
    run(
      () =>
        Promise.resolve(onRetryTitle(conversationId)).finally(() =>
          setRetryingIds((current) => {
            const next = new Set(current)
            next.delete(conversationId)
            return next
          }),
        ),
      'Failed to retry conversation title generation',
    )
  }
  const menuConversation =
    menu?.kind === 'conversation'
      ? chatList.find((chat) => chat.id === menu.conversationId)
      : undefined
  /** 点过「再显示」的项目此刻列出的对话数；没有的按 EXPANDED_CONVERSATION_LIMIT */
  const [shownCounts, setShownCounts] = useState<ReadonlyMap<string, number>>(
    () => new Map(),
  )
  const setShownCount = (projectId: string, count: number | null) => {
    setShownCounts((current) => {
      if (current.get(projectId) === (count ?? undefined)) return current
      const next = new Map(current)
      if (count === null) next.delete(projectId)
      else next.set(projectId, count)
      return next
    })
  }

  const conversationsByProject = useMemo(
    () =>
      new Map(
        projects.map((project) => [
          project.id,
          selectProjectConversations(chatList, project.id),
        ]),
      ),
    [chatList, projects],
  )

  // 当前对话还没落盘、又在某个项目里，说明正停在这个项目的主页上
  const isOnProjectHome = !chatList.some(
    (chat) => chat.id === currentConversationId,
  )

  return (
    <section className="yolo-chat-sidebar-projects">
      <div className="yolo-chat-sidebar-section-header">
        <span>{t('chat.projects.section', 'Projects')}</span>
        <button
          type="button"
          className="yolo-chat-sidebar-section-action"
          aria-label={t('chat.projects.newTitle', 'New project')}
          onClick={onCreateProject}
        >
          <Plus size={14} />
        </button>
      </div>
      <ul className="yolo-chat-sidebar-project-list">
        {projects.length === 0 ? (
          <li>
            <button
              type="button"
              className="yolo-chat-sidebar-project-empty"
              onClick={onCreateProject}
            >
              <Plus size={14} />
              <span>{t('chat.projects.newTitle', 'New project')}</span>
            </button>
          </li>
        ) : null}
        {projects.map((project) => (
          <SidebarProjectItem
            key={project.id}
            project={project}
            conversations={conversationsByProject.get(project.id) ?? []}
            expanded={expandedIds.has(project.id)}
            shownCount={
              shownCounts.get(project.id) ?? EXPANDED_CONVERSATION_LIMIT
            }
            onSetShownCount={(count) => setShownCount(project.id, count)}
            active={project.id === currentProjectId && isOnProjectHome}
            currentConversationId={currentConversationId}
            runSummariesByConversationId={runSummariesByConversationId}
            onSetExpanded={(expanded) => {
              // 收起项目时「再显示」也一并收起，下次展开从头来
              if (!expanded) setShownCount(project.id, null)
              onSetExpanded(project.id, expanded)
            }}
            onOpenProject={onOpenProject}
            onSelectConversation={onSelectConversation}
            menuOpen={
              menu?.kind === 'project' && menu.project.id === project.id
            }
            onOpenMenu={(anchor) =>
              setMenu({ kind: 'project', project, anchor })
            }
            onCloseMenu={closeMenu}
            menuConversationId={
              menu?.kind === 'conversation' ? menu.conversationId : null
            }
            onOpenConversationMenu={(conversationId, anchor) =>
              setMenu({ kind: 'conversation', conversationId, anchor })
            }
            editingConversationId={editingId}
            onFinishEdit={(conversationId, title) => {
              setEditingId(null)
              if (title === null) return
              run(
                () => onUpdateTitle(conversationId, title),
                'Failed to update conversation title',
              )
            }}
            retryingConversationIds={retryingIds}
          />
        ))}
      </ul>
      {menu?.kind === 'project' ? (
        <ContextMenu
          key={menu.project.id}
          anchor={menu.anchor}
          label={t('chat.projects.more', 'More')}
          onClose={closeMenu}
        >
          <ContextMenuItem
            icon={<Settings2 />}
            label={t('chat.projects.editTitle', 'Project settings')}
            onClick={() => {
              closeMenu()
              onOpenProjectSettings(menu.project)
            }}
          />
          <hr />
          <ContextMenuItem
            icon={<Trash2 />}
            danger
            label={t('chat.projects.deleteTitle', 'Delete project')}
            onClick={() => {
              closeMenu()
              onDeleteProject(menu.project)
            }}
          />
        </ContextMenu>
      ) : null}
      {menu?.kind === 'conversation' && menuConversation ? (
        <ConversationMenu
          key={menuConversation.id}
          conversation={menuConversation}
          anchor={menu.anchor}
          onClose={closeMenu}
          onRename={() => setEditingId(menuConversation.id)}
          projects={projects}
          onMoveToProject={(projectId) =>
            void onMoveToProject(menuConversation.id, projectId)
          }
          retryingTitle={retryingIds.has(menuConversation.id)}
          onRetryTitle={() => retryTitle(menuConversation.id)}
          onExport={() =>
            run(
              () => onExportConversation(menuConversation.id),
              'Failed to export conversation',
            )
          }
          confirmingDelete={deletion.confirmingId === menuConversation.id}
          onRequestDelete={() => deletion.request(menuConversation.id)}
        />
      ) : null}
    </section>
  )
}

function SidebarProjectItem({
  project,
  conversations,
  expanded,
  shownCount,
  onSetShownCount,
  active,
  currentConversationId,
  runSummariesByConversationId,
  onSetExpanded,
  onOpenProject,
  onSelectConversation,
  menuOpen,
  onOpenMenu,
  onCloseMenu,
  menuConversationId,
  onOpenConversationMenu,
  editingConversationId,
  onFinishEdit,
  retryingConversationIds,
}: {
  project: ChatProject
  /** 这个项目的全部对话，按顺序 */
  conversations: readonly ChatConversationMetadata[]
  expanded: boolean
  /** 列出前几个对话 */
  shownCount: number
  /** null 表示收回到默认的前几个 */
  onSetShownCount: (count: number | null) => void
  active: boolean
  currentConversationId: string
  runSummariesByConversationId: Map<string, AgentConversationRunSummary>
  onSetExpanded: (expanded: boolean) => void
  onOpenProject: (project: ChatProject) => void
  onSelectConversation: (conversationId: string) => void
  /** 这个项目的菜单开着：指针不在行上，行尾按钮仍要留着 */
  menuOpen: boolean
  onOpenMenu: (anchor: ContextMenuAnchor) => void
  onCloseMenu: () => void
  menuConversationId: string | null
  onOpenConversationMenu: (
    conversationId: string,
    anchor: ContextMenuAnchor,
  ) => void
  editingConversationId: string | null
  /** title 为 null 表示放弃改名 */
  onFinishEdit: (conversationId: string, title: string | null) => void
  retryingConversationIds: ReadonlySet<string>
}) {
  const { t } = useLanguage()
  const cardRef = useRef<HTMLLIElement>(null)
  // 卡片此刻显示的样子：收起、少列几个时要等动画播完才真的变（见
  // useProjectCardDisclosure）。箭头和底色（is-open）跟着 expanded 立即变
  const { display, disclosing } = useProjectCardDisclosure(cardRef, {
    expanded,
    count: shownCount,
  })
  const hasMore = conversations.length > EXPANDED_CONVERSATION_LIMIT
  // 列出的对话，再加一条「下一条」：叠在「再显示」那一行下面藏着，拖出一条
  // 时由它补上来（见 useSidebarConversationSort）。和转正后是同一个 key，
  // 放下时 React 沿用同一个元素，不用再动
  const shown = conversations.slice(0, display.count + 1)
  /**
   * 点过之后还没列出的对话数；不大于 0 时最后一行是「收起」。按点过之后的
   * shownCount 算，不等动画：这一行贴着底边走，文字点下去就换
   */
  const hidden = conversations.length - shownCount
  const runStates = conversations.map((chat) =>
    getRunState(runSummariesByConversationId.get(chat.id)),
  )
  const projectRunState: RunState = runStates.includes('waiting')
    ? 'waiting'
    : runStates.includes('running')
      ? 'running'
      : null

  return (
    // 展开的项目连同它的对话是一张项目色的淡色卡片；拖着别处的对话悬停时
    // 整个项目（展开时是整张卡片）高亮，松手就放进这个项目
    <li
      ref={cardRef}
      className={`yolo-chat-sidebar-project-item${
        expanded ? ' is-open' : ''
      }${display.expanded ? ' is-expanded' : ''}`}
      data-disclosing={disclosing ?? undefined}
      style={projectColorStyle(project.color)}
      {...{ [DROP_PROJECT_ATTRIBUTE]: project.id }}
    >
      <div
        className={`yolo-chat-sidebar-project${active ? ' is-active' : ''}${
          menuOpen ? ' is-menu-open' : ''
        }`}
        onContextMenu={(event) => {
          event.preventDefault()
          onOpenMenu({
            element: event.currentTarget,
            pointer: { x: event.clientX, y: event.clientY },
          })
        }}
      >
        <button
          type="button"
          className="yolo-chat-sidebar-project-main"
          aria-expanded={expanded}
          onClick={() => onSetExpanded(!expanded)}
        >
          <span className="yolo-chat-sidebar-project-icon">
            <ObsidianIcon name={project.icon ?? PROJECT_ICONS[0]} />
          </span>
          <span className="yolo-chat-sidebar-project-name">{project.name}</span>
        </button>
        <span className="yolo-chat-sidebar-project-meta">
          {projectRunState ? (
            <RunDot state={projectRunState} />
          ) : conversations.length > 0 ? (
            conversations.length
          ) : null}
        </span>
        <div className="yolo-chat-sidebar-project-actions">
          <button
            type="button"
            className="yolo-chat-sidebar-project-action"
            aria-label={t('chat.projects.more', 'More')}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={(event) => {
              if (menuOpen) onCloseMenu()
              else onOpenMenu({ element: event.currentTarget })
            }}
          >
            <Ellipsis size={15} />
          </button>
          <button
            type="button"
            className="yolo-chat-sidebar-project-action"
            aria-label={t('chat.newChat', 'New chat')}
            onClick={() => {
              // 接下来的新对话会列在这个项目里，展开让它看得见
              onSetExpanded(true)
              onOpenProject(project)
            }}
          >
            <SquarePen size={14} />
          </button>
        </div>
      </div>
      {display.expanded ? (
        <ul className="yolo-chat-sidebar-project-conversations">
          {conversations.length === 0 ? (
            <li className="yolo-chat-sidebar-project-conversations-empty">
              {t('chat.projects.noConversations', 'No conversations yet')}
            </li>
          ) : null}
          {shown.map((chat, index) => (
            <ProjectConversationRow
              key={chat.id}
              chat={chat}
              peek={index === display.count}
              projectId={project.id}
              active={chat.id === currentConversationId}
              runState={getRunState(runSummariesByConversationId.get(chat.id))}
              menuOpen={chat.id === menuConversationId}
              editing={chat.id === editingConversationId}
              retryingTitle={retryingConversationIds.has(chat.id)}
              onSelect={onSelectConversation}
              onOpenMenu={onOpenConversationMenu}
              onCloseMenu={onCloseMenu}
              onFinishEdit={onFinishEdit}
            />
          ))}
          {hasMore ? (
            // 还有没列出的对话时，这个列表是满的：拖进来的对话会把最后一个
            // 挤到「更多」里（见 useSidebarConversationSort）
            <li
              className="yolo-chat-sidebar-project-more-row"
              {...(hidden > 0
                ? { [SORT_CAPPED_ATTRIBUTE]: projectSortGroup(project.id) }
                : undefined)}
            >
              <button
                type="button"
                className="yolo-chat-sidebar-project-conversation yolo-chat-sidebar-project-more"
                onClick={() =>
                  onSetShownCount(
                    hidden > 0 ? shownCount + EXPANDED_CONVERSATION_STEP : null,
                  )
                }
              >
                {hidden > 0
                  ? t('chat.projects.showMore', 'Show {count} more').replace(
                      '{count}',
                      String(Math.min(hidden, EXPANDED_CONVERSATION_STEP)),
                    )
                  : t('chat.projects.showLess', 'Show less')}
              </button>
            </li>
          ) : null}
        </ul>
      ) : null}
    </li>
  )
}

function ProjectConversationRow({
  chat,
  peek,
  projectId,
  active,
  runState,
  menuOpen,
  editing,
  retryingTitle,
  onSelect,
  onOpenMenu,
  onCloseMenu,
  onFinishEdit,
}: {
  chat: ChatConversationMetadata
  /** 还没列出的下一条：藏在「再显示」那一行下面，不能点、不参与拖动 */
  peek: boolean
  projectId: string
  active: boolean
  runState: RunState
  menuOpen: boolean
  editing: boolean
  retryingTitle: boolean
  onSelect: (conversationId: string) => void
  onOpenMenu: (conversationId: string, anchor: ContextMenuAnchor) => void
  onCloseMenu: () => void
  onFinishEdit: (conversationId: string, title: string | null) => void
}) {
  const { t } = useLanguage()
  const title = getConversationDisplayTitle(
    chat.title,
    t('chat.untitledConversation', 'New chat'),
  )
  const moreLabelId = useId()
  const isMobile = Platform.isMobileApp
  const longPress = useLongPress<HTMLButtonElement>({
    enabled: isMobile,
    onLongPress: (element) => onOpenMenu(chat.id, { element }),
  })
  if (editing && !peek) {
    return (
      <li>
        <div className="yolo-chat-sidebar-project-conversation-editor">
          <TitleEditor
            title={title}
            className="yolo-chat-sidebar-project-conversation-input"
            ariaLabel={t(
              'chat.paneTitle.editingAriaLabel',
              'Editing conversation title',
            )}
            onDone={(nextTitle) => onFinishEdit(chat.id, nextTitle)}
          />
        </div>
      </li>
    )
  }
  return (
    <li
      className={
        peek ? PROJECT_PEEK_CLASS : 'yolo-chat-sidebar-project-conversation-row'
      }
      aria-hidden={peek || undefined}
    >
      {/* 拖动排序见 useSidebarConversationSort，拖动的是这个按钮 */}
      <button
        type="button"
        className={`yolo-chat-sidebar-project-conversation${
          active ? ' is-active' : ''
        }${menuOpen ? ' is-menu-open' : ''}${
          retryingTitle ? ' is-retrying' : ''
        }`}
        tabIndex={peek ? -1 : undefined}
        {...(peek
          ? undefined
          : sortableRowAttributes(chat.id, projectSortGroup(projectId)))}
        {...longPress.handlers}
        onPointerLeave={longPress.cancel}
        onClick={() => {
          if (!longPress.consumeClick()) onSelect(chat.id)
        }}
        onContextMenu={(event) => {
          event.preventDefault()
          // 安卓长按也会发这个事件，移动端一律走上面的长按
          if (isMobile) return
          onOpenMenu(chat.id, {
            element: event.currentTarget,
            pointer: { x: event.clientX, y: event.clientY },
          })
        }}
      >
        <span className="yolo-chat-sidebar-project-conversation-title">
          {title}
        </span>
        {chat.cliSession ? (
          <ChatRuntimeBadge runtimeId={chat.cliSession.runtimeId} />
        ) : null}
        <RunDot state={runState} />
      </button>
      {peek || isMobile ? null : (
        <button
          type="button"
          className="yolo-chat-sidebar-project-conversation-more"
          aria-labelledby={moreLabelId}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onClick={(event) => {
            if (menuOpen) onCloseMenu()
            else onOpenMenu(chat.id, { element: event.currentTarget })
          }}
        >
          <Ellipsis size={15} />
          <span id={moreLabelId} className="yolo-sr-only">
            {t('sidebar.chatList.moreActions', 'More actions')}
          </span>
        </button>
      )}
    </li>
  )
}
