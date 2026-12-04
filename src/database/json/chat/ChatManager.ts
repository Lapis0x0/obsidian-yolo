import { App, normalizePath } from 'obsidian'
import path from 'path-browserify'
import { v4 as uuidv4 } from 'uuid'

import { ensureUserDataRootDir } from '../../../core/paths/yoloManagedData'
import { getYoloUserDataRootDir } from '../../../core/paths/yoloPaths'
import { editUndoSnapshotStore } from '../../../utils/chat/editUndoSnapshotStore'
import { deleteEditReviewSnapshotStore } from '../../edit-review/editReviewSnapshotStore'
import { AbstractJsonRepository } from '../base'
import { CHAT_DIR } from '../constants'
import { EmptyChatTitleException } from '../exception'

import { deletePromptSnapshotStore } from './promptSnapshotStore'
import {
  CHAT_SCHEMA_VERSION,
  ChatConversation,
  ChatConversationMetadata,
  getChatConversationOrigin,
  getLegacyChatSortKey,
} from './types'

/**
 * Serializes every read-modify-write of one conversation file, and of the
 * index, across all `ChatManager` instances in this realm. Writers are many
 * (the agent service, chat views, the provider-session pointer, external
 * agent tasks) and each builds its own instance, so a queue owned by an
 * instance cannot order them: two writers would each read the old file and
 * the later write would drop the earlier one's fields.
 */
const exclusiveChains = new Map<string, Promise<void>>()

function runExclusive<R>(key: string, operation: () => Promise<R>): Promise<R> {
  const previous = exclusiveChains.get(key) ?? Promise.resolve()
  const run = previous.then(operation)
  const tail = run.then(
    () => undefined,
    () => undefined,
  )
  exclusiveChains.set(key, tail)
  void tail.then(() => {
    if (exclusiveChains.get(key) === tail) exclusiveChains.delete(key)
  })
  return run
}

const conversationLockKey = (id: string) => `conversation:${id}`
const INDEX_LOCK_KEY = 'index'

/**
 * What a `mutateChat` call decides from the file as it is now: the
 * conversation to write (a new one when the file does not exist yet), or
 * null to leave the file as it is.
 */
export type ChatMutation = (
  current: ChatConversation | null,
) => ChatConversation | null | Promise<ChatConversation | null>

export type ChatUpdates = Partial<
  Omit<
    ChatConversation,
    'id' | 'createdAt' | 'updatedAt' | 'schemaVersion' | 'origin'
  >
>

export class ChatManager extends AbstractJsonRepository<
  ChatConversation,
  ChatConversationMetadata
> {
  private static readonly INDEX_FILE_NAME = 'chat_index.json'
  private readonly settings?: {
    yolo?: {
      baseDir?: string
    }
  } | null

  constructor(
    app: App,
    settings?: {
      yolo?: {
        baseDir?: string
      }
    } | null,
  ) {
    const normalizedSettings = settings ?? null
    super(app, `${getYoloUserDataRootDir(settings)}/${CHAT_DIR}`, {
      prepareDataDir: async () => {
        const rootDir = await ensureUserDataRootDir(app, normalizedSettings)
        return normalizePath(`${rootDir}/${CHAT_DIR}`)
      },
    })
    this.settings = normalizedSettings
  }

  protected generateFileName(chat: ChatConversation): string {
    return `v${chat.schemaVersion}_${chat.id}.json`
  }

  protected parseFileName(fileName: string): ChatConversationMetadata | null {
    const stableRegex = new RegExp(
      `^v${CHAT_SCHEMA_VERSION}_([0-9a-f-]+)\\.json$`,
    )
    const stableMatch = fileName.match(stableRegex)
    if (stableMatch) {
      return {
        id: stableMatch[1],
        schemaVersion: CHAT_SCHEMA_VERSION,
        title: '',
        updatedAt: 0,
        origin: 'user',
      }
    }

    const legacyRegex = new RegExp(
      `^v${CHAT_SCHEMA_VERSION}_(.+)_(\\d+)_([0-9a-f-]+)\\.json$`,
    )
    const legacyMatch = fileName.match(legacyRegex)
    if (!legacyMatch) return null

    const title = this.decodeTitle(legacyMatch[1])
    const updatedAt = parseInt(legacyMatch[2], 10)
    const id = legacyMatch[3]

    return {
      id,
      schemaVersion: CHAT_SCHEMA_VERSION,
      title,
      updatedAt,
      origin: 'user',
    }
  }

  private decodeTitle(encodedTitle: string): string {
    let candidate = encodedTitle
    for (let i = 0; i < 3; i += 1) {
      try {
        return decodeURIComponent(candidate)
      } catch (_error) {
        candidate = candidate.slice(0, -1)
      }
    }
    return encodedTitle
  }

  /** A conversation that does not exist yet, filled in with the defaults. */
  public static newChat(
    initialData: Partial<ChatConversation>,
  ): ChatConversation {
    const now = Date.now()
    return {
      id: uuidv4(),
      title: 'New chat',
      messages: [],
      createdAt: now,
      updatedAt: now,
      // New conversations go to the top of the list
      sortKey: now,
      schemaVersion: CHAT_SCHEMA_VERSION,
      ...initialData,
      origin: getChatConversationOrigin(initialData),
    }
  }

  /** The conversation with `updates` applied, as `updateChat` writes it. */
  public static applyUpdates(
    chat: ChatConversation,
    updates: ChatUpdates,
    options?: { touchUpdatedAt?: boolean },
  ): ChatConversation {
    if (updates.title !== undefined && updates.title.length === 0) {
      throw new EmptyChatTitleException()
    }
    return {
      ...chat,
      ...updates,
      updatedAt:
        options?.touchUpdatedAt === false ? chat.updatedAt : Date.now(),
    }
  }

  /**
   * The one way a conversation file changes. `mutate` sees the file as it is
   * at the moment of the write — every other write to this conversation waits
   * until this one has landed — and returns what to write, so fields another
   * writer set in between are never written back stale. Creating the file
   * goes through here too, so two writers that both find it missing cannot
   * both create it. Returns the conversation as it is afterwards.
   */
  public mutateChat(
    id: string,
    mutate: ChatMutation,
  ): Promise<ChatConversation | null> {
    return runExclusive(conversationLockKey(id), async () => {
      const allMetadata = await this.listMetadata()
      const targetMetadata = allMetadata.find((meta) => meta.id === id)
      const current = targetMetadata
        ? await this.read(targetMetadata.fileName)
        : null
      const next = await mutate(current)
      if (!next) return current
      if (next.id !== id) {
        throw new Error(`Conversation ${id} cannot be written as ${next.id}`)
      }
      const nextFileName = this.generateFileName(next)
      // A write that changes nothing but `updatedAt` still marks both the
      // conversation file and the index dirty for whatever syncs the vault,
      // so skip it. `updatedAt` tracks content changes; leaving it untouched
      // when the content is identical is the correct reading of the field,
      // not a compromise.
      if (
        current &&
        targetMetadata &&
        nextFileName === targetMetadata.fileName &&
        this.contentSignature(next) === this.contentSignature(current)
      ) {
        return current
      }

      const nextPath = normalizePath(path.join(this.dataDir, nextFileName))
      await this.writeFile(nextPath, JSON.stringify(next, null, 2))
      if (targetMetadata && targetMetadata.fileName !== nextFileName) {
        await this.delete(targetMetadata.fileName)
      }
      await this.upsertIndex(next)
      return next
    })
  }

  public async createChat(
    initialData: Partial<ChatConversation>,
  ): Promise<ChatConversation> {
    const newChat = ChatManager.newChat(initialData)
    let existed = false
    const written = await this.mutateChat(newChat.id, (current) => {
      if (current) {
        existed = true
        return null
      }
      return newChat
    })
    if (existed || !written) {
      throw new Error(`Conversation already exists: ${newChat.id}`)
    }
    return written
  }

  public async findById(id: string): Promise<ChatConversation | null> {
    const allMetadata = await this.listMetadata()
    const targetMetadata = allMetadata.find((meta) => meta.id === id)

    if (!targetMetadata) return null

    return this.read(targetMetadata.fileName)
  }

  /** Writes `updates` onto the conversation; null when it does not exist. */
  public async updateChat(
    id: string,
    updates: ChatUpdates,
    options?: {
      touchUpdatedAt?: boolean
    },
  ): Promise<ChatConversation | null> {
    return this.mutateChat(id, (current) =>
      current ? ChatManager.applyUpdates(current, updates, options) : null,
    )
  }

  public async deleteChat(id: string): Promise<boolean> {
    const deleted = await runExclusive(conversationLockKey(id), async () => {
      const allMetadata = await this.listMetadata()
      const targetMetadata = allMetadata.find((meta) => meta.id === id)
      if (!targetMetadata) return false
      await this.delete(targetMetadata.fileName)
      return true
    })
    if (!deleted) return false

    await deletePromptSnapshotStore(this.app, id, this.settings)
    await deleteEditReviewSnapshotStore(this.app, id)
    editUndoSnapshotStore.deleteConversation(id)
    await this.removeFromIndex(id)
    return true
  }

  public listChats(): Promise<ChatConversationMetadata[]> {
    // The reconcile reads the index, rebuilds it and writes it back, so it
    // runs under the index lock like every other index write.
    return runExclusive(INDEX_LOCK_KEY, () => this.reconcileIndex())
  }

  private async reconcileIndex(): Promise<ChatConversationMetadata[]> {
    // The conversation files on disk are the source of truth; chat_index.json
    // is only a metadata cache that lets us skip reading every file on each
    // list. Reconcile against the directory so a missing / empty / stale index
    // can never hide conversations that actually exist on disk (e.g. after a
    // manual folder copy or an interrupted sync).
    const onDisk = await this.listMetadata()
    const cachedList = this.normalizeIndex((await this.readIndex()) ?? [])
    const cachedById = new Map(cachedList.map((entry) => [entry.id, entry]))

    // normalizeIndex dedups by id (a conversation may briefly have both a
    // stable and a legacy filename), matching the previous rebuild behavior.
    const reconciled = this.normalizeIndex(
      await Promise.all(
        onDisk.map(async (meta) => {
          // Trust the cache only for non-degenerate entries. A real chat never
          // has an empty title (createChat/updateChat reject it), so an empty
          // title marks a placeholder previously written for an unreadable
          // file — fall through and re-read it so it can self-heal.
          const cached = cachedById.get(meta.id)
          if (cached && cached.title) return cached
          const conversation = await this.readSafe(meta.fileName)
          return this.toMetadata(conversation ?? meta)
        }),
      ),
    ).map((entry) =>
      // A conversation from before the list was user-ordered keeps the place
      // it has now. Frozen into the index only: its file gets a key the first
      // time it is dragged, and upsertIndex carries the frozen one over until
      // then.
      entry.sortKey === undefined
        ? { ...entry, sortKey: getLegacyChatSortKey(entry) }
        : entry,
    )

    await this.writeIndexIfChanged(cachedList, reconciled)
    return this.sortByUpdatedAt(reconciled)
  }

  // Key order is stable here because the compared objects are both derived from
  // the same stored conversation via spread, so a plain stringify is enough.
  private contentSignature(chat: ChatConversation): string {
    const { updatedAt: _updatedAt, ...rest } = chat
    return JSON.stringify(rest)
  }

  private async readSafe(fileName: string): Promise<ChatConversation | null> {
    try {
      return await this.read(fileName)
    } catch (error) {
      // A single corrupt / half-written conversation file must not reject the
      // whole list; surface a filename-derived placeholder instead. Log only
      // the message: the console retains logged objects, and a JSON
      // SyntaxError keeps the whole file content alive (#626).
      console.error(
        '[YOLO] Failed to read chat file',
        fileName,
        error instanceof Error ? error.message : String(error),
      )
      return null
    }
  }

  private async readIndex(): Promise<ChatConversationMetadata[] | null> {
    const filePath = this.getIndexPath()
    if (!(await this.app.vault.adapter.exists(filePath))) {
      return null
    }
    try {
      const content = await this.app.vault.adapter.read(filePath)
      const parsed = JSON.parse(content) as ChatConversationMetadata[]
      return Array.isArray(parsed) ? parsed : null
    } catch (error) {
      console.error('[YOLO] Failed to read chat index', error)
      return null
    }
  }

  private async writeIndex(list: ChatConversationMetadata[]): Promise<void> {
    await this.ensureDataDir()
    const filePath = this.getIndexPath()
    await this.writeFile(filePath, JSON.stringify(list, null, 2))
  }

  private async writeIndexIfChanged(
    previous: ChatConversationMetadata[],
    next: ChatConversationMetadata[],
  ): Promise<void> {
    // Compare by content (id-sorted) so that a pure ordering difference between
    // the cached index and the disk-derived list does not trigger a rewrite.
    const previousJson = JSON.stringify(this.sortById(previous))
    const nextJson = JSON.stringify(this.sortById(next))
    if (previousJson !== nextJson) {
      await this.writeIndex(next)
    }
  }

  private sortById(
    list: ChatConversationMetadata[],
  ): ChatConversationMetadata[] {
    return [...list].sort((a, b) => a.id.localeCompare(b.id))
  }

  private toMetadata(
    source: Pick<
      ChatConversation,
      'id' | 'title' | 'updatedAt' | 'schemaVersion' | 'origin' | 'cliSession'
    > & {
      isPinned?: boolean
      pinnedAt?: number
      projectId?: string
      sortKey?: number
    },
  ): ChatConversationMetadata {
    return {
      id: source.id,
      title: source.title,
      updatedAt: source.updatedAt,
      schemaVersion: source.schemaVersion,
      isPinned: source.isPinned ?? false,
      pinnedAt: source.pinnedAt,
      projectId: source.projectId,
      sortKey: source.sortKey,
      origin: getChatConversationOrigin(source),
      cliSession: source.cliSession,
    }
  }

  private normalizeIndex(
    list: ChatConversationMetadata[],
  ): ChatConversationMetadata[] {
    const map = new Map<string, ChatConversationMetadata>()
    list.forEach((item) => {
      // Drop garbage entries (e.g. a hand-corrupted index with a non-string
      // id) at the source so downstream id handling stays safe.
      if (!item || typeof item.id !== 'string' || item.id.length === 0) return
      const normalizedItem = {
        ...item,
        origin: getChatConversationOrigin(item),
      }
      const existing = map.get(item.id)
      if (!existing) {
        map.set(item.id, normalizedItem)
        return
      }
      const preferred = this.pickPreferredIndexEntry(existing, normalizedItem)
      map.set(item.id, preferred)
    })
    return Array.from(map.values())
  }

  private pickPreferredIndexEntry(
    current: ChatConversationMetadata,
    next: ChatConversationMetadata,
  ): ChatConversationMetadata {
    const currentUpdated = current.updatedAt ?? 0
    const nextUpdated = next.updatedAt ?? 0
    if (nextUpdated > currentUpdated) return next
    if (nextUpdated < currentUpdated) return current

    const currentPinnedAt = current.pinnedAt ?? 0
    const nextPinnedAt = next.pinnedAt ?? 0
    if (nextPinnedAt > currentPinnedAt) return next
    if (nextPinnedAt < currentPinnedAt) return current

    if (next.isPinned && !current.isPinned) return next
    return current
  }

  private sortByUpdatedAt(
    list: ChatConversationMetadata[],
  ): ChatConversationMetadata[] {
    return [...list].sort((a, b) => b.updatedAt - a.updatedAt)
  }

  private upsertIndex(chat: ChatConversation): Promise<void> {
    return runExclusive(INDEX_LOCK_KEY, () => this.upsertIndexEntry(chat))
  }

  private async upsertIndexEntry(chat: ChatConversation): Promise<void> {
    const index = (await this.readIndex()) ?? []
    const normalized = this.normalizeIndex(index)
    const targetIndex = normalized.findIndex((item) => item.id === chat.id)
    const entry: ChatConversationMetadata = {
      id: chat.id,
      title: chat.title,
      updatedAt: chat.updatedAt,
      schemaVersion: chat.schemaVersion,
      isPinned: chat.isPinned ?? false,
      pinnedAt: chat.pinnedAt,
      projectId: chat.projectId,
      sortKey: chat.sortKey ?? normalized[targetIndex]?.sortKey,
      origin: getChatConversationOrigin(chat),
      cliSession: chat.cliSession,
    }
    if (targetIndex === -1) {
      normalized.push(entry)
    } else {
      normalized[targetIndex] = entry
    }
    await this.writeIndex(normalized)
  }

  private removeFromIndex(id: string): Promise<void> {
    return runExclusive(INDEX_LOCK_KEY, () => this.removeIndexEntry(id))
  }

  private async removeIndexEntry(id: string): Promise<void> {
    const index = await this.readIndex()
    if (!index) return
    const next = index.filter((item) => item.id !== id)
    await this.writeIndex(next)
  }

  private getIndexPath(): string {
    return normalizePath(`${this.dataDir}/${ChatManager.INDEX_FILE_NAME}`)
  }

  private async ensureDataDir(): Promise<void> {
    if (!(await this.app.vault.adapter.exists(this.dataDir))) {
      await this.app.vault.adapter.mkdir(this.dataDir)
    }
  }
}
