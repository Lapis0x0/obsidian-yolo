import { Check, ChevronDown, FolderInput, Trash2, X } from 'lucide-react'
import { Platform } from 'obsidian'
import {
  type MouseEvent as ReactMouseEvent,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react'

import { useLanguage } from '../../../contexts/language-context'
import type { AgentConversationRunSummary } from '../../../core/agent/service'
import type { ChatConversationMetadata } from '../../../database/json/chat/types'
import type { ChatProject } from '../../../types/project.types'
import { getConversationDisplayTitle } from '../../../utils/chat/conversationTitle'
import { ChatRuntimeBadge } from '../ChatHistoryList'
import {
  ContextMenu,
  type ContextMenuAnchor,
  ContextMenuItem,
  ContextSubmenu,
} from '../ContextMenu'
import { ProjectMenuItems } from '../ConversationMenu'
import { TitleEditor } from '../TitleEditor'
import {
  type ConversationActions,
  type ConversationMenuController,
  ConversationMoreButton,
  useConversationMenu,
  useConversationRowProps,
} from '../useConversationMenu'
import { useDeleteConfirmation } from '../useDeleteConfirmation'

import { MARQUEE_ROW_ATTRIBUTE } from './marqueeSelection'
import {
  type ConversationSelection,
  useConversationSelection,
} from './useConversationSelection'

const isModEvent = (event: ReactMouseEvent): boolean =>
  Platform.isMacOS ? event.metaKey : event.ctrlKey

function ConversationRow({
  chat,
  summary,
  time,
  onOpen,
  menu,
  selection,
  onOpenSelectionMenu,
}: {
  chat: ChatConversationMetadata
  summary: AgentConversationRunSummary | undefined
  time: string
  onOpen: (conversationId: string) => void
  menu: ConversationMenuController
  selection: ConversationSelection
  onOpenSelectionMenu: (anchor: ContextMenuAnchor) => void
}) {
  const { t } = useLanguage()
  const titleId = useId()
  const title = getConversationDisplayTitle(
    chat.title,
    t('chat.untitledConversation', 'New chat'),
  )
  const editing = menu.editingId === chat.id
  const selected = selection.selectedIds.includes(chat.id)
  const rowProps = useConversationRowProps({
    conversationId: chat.id,
    menu,
    onSelect: (conversationId, event) => {
      if (selection.active || event.shiftKey || isModEvent(event)) {
        selection.toggle(conversationId, { range: event.shiftKey })
        return
      }
      onOpen(conversationId)
    },
    // 选中的行上右键、长按，操作的是全部选中的
    onOpenMenu: selected ? onOpenSelectionMenu : undefined,
  })
  return (
    <div
      className={`yolo-project-home-conversation-row${
        editing ? ' is-editing' : ''
      }${selected ? ' is-selected' : ''}`}
    >
      <button
        type="button"
        role="checkbox"
        aria-checked={selected}
        aria-labelledby={titleId}
        className="yolo-project-home-conversation-check"
        onClick={(event) =>
          selection.toggle(chat.id, { range: event.shiftKey })
        }
      >
        <span>
          <Check size={12} />
        </span>
      </button>
      <button
        type="button"
        className={`yolo-project-home-conversation${
          menu.retryingIds.has(chat.id) ? ' is-retrying' : ''
        }`}
        {...{ [MARQUEE_ROW_ATTRIBUTE]: chat.id }}
        {...rowProps}
      >
        <span className="yolo-project-home-conversation-title">
          <span id={titleId}>{title}</span>
          {summary?.isActive ? (
            <span
              className={`yolo-chat-run-dot is-${
                summary.isWaitingApproval ? 'waiting' : 'running'
              }`}
            />
          ) : null}
        </span>
        {chat.cliSession ? (
          <ChatRuntimeBadge runtimeId={chat.cliSession.runtimeId} />
        ) : null}
        <span className="yolo-project-home-conversation-time">{time}</span>
      </button>
      {editing ? (
        <TitleEditor
          title={title}
          className="yolo-project-home-conversation-input"
          ariaLabel={t(
            'chat.paneTitle.editingAriaLabel',
            'Editing conversation title',
          )}
          onDone={(nextTitle) => menu.finishEdit(chat.id, nextTitle)}
        />
      ) : selection.active ? null : (
        <ConversationMoreButton
          conversationId={chat.id}
          menu={menu}
          className="yolo-project-home-conversation-more"
        />
      )}
    </div>
  )
}

/**
 * 项目主页的对话列表：打开、单条管理（和侧边栏同一份菜单），以及多选后批量
 * 移动、删除。
 */
export function ProjectConversations({
  project,
  conversations,
  runSummariesByConversationId,
  formatTime,
  onOpen,
  projects,
  conversationActions,
}: {
  project: ChatProject
  conversations: readonly ChatConversationMetadata[]
  runSummariesByConversationId: Map<string, AgentConversationRunSummary>
  formatTime: (timestamp: number) => string
  onOpen: (conversationId: string) => void
  projects: readonly ChatProject[]
  conversationActions: ConversationActions
}) {
  const { t } = useLanguage()
  const listRef = useRef<HTMLDivElement>(null)
  const ids = useMemo(
    () => conversations.map((chat) => chat.id),
    [conversations],
  )
  const [selectionMenu, setSelectionMenu] = useState<{
    kind: 'move' | 'actions'
    anchor: ContextMenuAnchor
  } | null>(null)
  const menu = useConversationMenu({
    conversations,
    projects,
    actions: conversationActions,
    onStartSelection: (conversationId) =>
      selection.toggle(conversationId, { range: false }),
  })
  const selection = useConversationSelection({
    listRef,
    ids,
    enabled: menu.editingId === null,
  })
  const { selectedIds } = selection
  const count = selectedIds.length

  /** 逐条做：每一条都要改写对话索引，并发会互相覆盖 */
  const runForSelected = (
    action: (conversationId: string) => unknown,
    failure: string,
  ) => {
    selection.clear()
    void (async () => {
      for (const conversationId of selectedIds) {
        try {
          await action(conversationId)
        } catch (error: unknown) {
          console.error(failure, error)
        }
      }
    })()
  }
  // 选择一变就是另一次删除，要重新确认
  const selectionKey = selectedIds.join('\n')
  const deletion = useDeleteConfirmation(() =>
    runForSelected(
      (conversationId) =>
        conversationActions.onDeleteConversation(conversationId),
      'Failed to delete conversation',
    ),
  )
  const confirmingDelete = count > 0 && deletion.confirmingId === selectionKey
  const deleteLabel = confirmingDelete
    ? t(
        'chat.projects.confirmDeleteSelected',
        'Click again to delete {count}',
      ).replace('{count}', String(count))
    : t('common.delete', 'Delete')
  const closeSelectionMenu = () => {
    setSelectionMenu(null)
    deletion.reset()
  }
  const moveItems = (
    <ProjectMenuItems
      projects={projects}
      currentProjectId={project.id}
      onPick={(projectId) => {
        closeSelectionMenu()
        if (projectId === project.id) return
        runForSelected(
          (conversationId) =>
            conversationActions.onMoveToProject(conversationId, projectId),
          'Failed to move conversation',
        )
      }}
    />
  )
  const moveLabel = t('chat.projects.moveToProject', 'Move to project')

  return (
    <section
      className={`yolo-project-home-conversations${
        selection.active ? ' is-selecting' : ''
      }${selection.hasGutter ? ' has-gutter' : ''}`}
    >
      <div className="yolo-project-home-section-title">
        {selection.active ? (
          <>
            <h2>
              {t('chat.projects.selectedCount', '{count} selected').replace(
                '{count}',
                String(count),
              )}
            </h2>
            <div className="yolo-project-home-selection-actions">
              <button
                type="button"
                aria-haspopup="menu"
                aria-expanded={selectionMenu?.kind === 'move'}
                onClick={(event) => {
                  if (selectionMenu?.kind === 'move') closeSelectionMenu()
                  else {
                    setSelectionMenu({
                      kind: 'move',
                      anchor: { element: event.currentTarget },
                    })
                  }
                }}
              >
                <FolderInput size={14} />
                <span>{moveLabel}</span>
                <ChevronDown size={12} />
              </button>
              <button
                type="button"
                className={`is-danger${confirmingDelete ? ' is-confirming' : ''}`}
                onClick={() => deletion.request(selectionKey)}
              >
                <Trash2 size={14} />
                <span>{deleteLabel}</span>
              </button>
              <button type="button" onClick={selection.clear}>
                <X size={14} />
                <span>{t('common.cancel', 'Cancel')}</span>
              </button>
            </div>
          </>
        ) : (
          <>
            <h2>{t('chat.projects.conversations', 'Conversations')}</h2>
            <span>{conversations.length}</span>
          </>
        )}
      </div>
      {conversations.length === 0 ? (
        <div className="yolo-project-home-empty">
          {t(
            'chat.projects.noConversationsHint',
            'Conversations you start here belong to this project.',
          )}
        </div>
      ) : (
        <div ref={listRef} className="yolo-project-home-conversation-list">
          {conversations.map((chat) => (
            <ConversationRow
              key={chat.id}
              chat={chat}
              summary={runSummariesByConversationId.get(chat.id)}
              time={formatTime(chat.updatedAt)}
              onOpen={onOpen}
              menu={menu}
              selection={selection}
              onOpenSelectionMenu={(anchor) =>
                setSelectionMenu({ kind: 'actions', anchor })
              }
            />
          ))}
        </div>
      )}
      {menu.element}
      {selectionMenu && selection.active ? (
        <ContextMenu
          anchor={selectionMenu.anchor}
          label={t('sidebar.chatList.moreActions', 'More actions')}
          onClose={closeSelectionMenu}
        >
          {selectionMenu.kind === 'move' ? (
            moveItems
          ) : (
            <>
              <ContextSubmenu icon={<FolderInput />} label={moveLabel}>
                {moveItems}
              </ContextSubmenu>
              <hr />
              <ContextMenuItem
                icon={<Trash2 />}
                danger
                confirming={confirmingDelete}
                label={deleteLabel}
                onClick={() => {
                  deletion.request(selectionKey)
                  if (confirmingDelete) closeSelectionMenu()
                }}
              />
            </>
          )}
        </ContextMenu>
      ) : null}
    </section>
  )
}
