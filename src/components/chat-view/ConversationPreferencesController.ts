import type { ChatMode, ToolChatMode } from '../../core/agent/chat-mode'
import { DEFAULT_ASSISTANT_ID } from '../../core/agent/default-assistant'
import {
  type ConversationPreferences,
  defaultConversationPreferences,
  trustProfileForMode,
} from '../../core/conversation/conversationPreferences'
import type { ConversationPreferencesStore } from '../../core/conversation/conversationPreferencesStore'
import type { RegisteredModuleChatModeV1 } from '../../core/modules/moduleChatModeRegistry'
import type { YoloSettings } from '../../settings/schema/setting.types'
import type { ReasoningLevel } from '../../types/reasoning'

import {
  type YoloByMode,
  resolveEffectiveChatMode,
} from './chat-input/ChatModeSelect'

/**
 * The open conversation's preferences as the view renders and runs them.
 * Everything here is read from `ConversationPreferencesStore`; the fields
 * that are not stored there are derived from it.
 */
export type ConversationPreferencesSnapshot = {
  conversationModelId: string
  /** The conversation's assistant, or a fallback when it was deleted. */
  conversationAssistantId: string
  reasoningLevel: ReasoningLevel
  /** The mode that runs: the chosen one unless this device cannot run it. */
  chatMode: ChatMode
  /** The mode the conversation chose. */
  persistedChatMode: ChatMode
  /** The trust profile of the mode that runs. */
  yoloEnabled: boolean
  /** Both tool modes' trust profiles, for the mode selector's two switches. */
  yoloByMode: YoloByMode
  cliModeByRuntime: ConversationPreferences['cliModeByRuntime']
  cliYoloByRuntime: ConversationPreferences['cliYoloByRuntime']
}

export type ConversationPreferencesControllerDeps = {
  store: ConversationPreferencesStore
  getSettings: () => YoloSettings
  getModuleChatModes: () => readonly RegisteredModuleChatModeV1[]
}

type Listener = () => void
type ModelChangeListener = (reasoningLevel: ReasoningLevel) => void

const resolveAssistantId = (
  settings: YoloSettings,
  assistantId: string,
): string =>
  settings.assistants.some((assistant) => assistant.id === assistantId)
    ? assistantId
    : (settings.currentAssistantId ??
      settings.assistants[0]?.id ??
      DEFAULT_ASSISTANT_ID)

const snapshotFor = (
  preferences: ConversationPreferences,
  settings: YoloSettings,
  moduleChatModes: readonly RegisteredModuleChatModeV1[],
): ConversationPreferencesSnapshot => {
  const chatMode = resolveEffectiveChatMode(
    preferences.chatMode,
    moduleChatModes,
  )
  return {
    conversationModelId: preferences.modelId,
    conversationAssistantId: resolveAssistantId(
      settings,
      preferences.assistantId,
    ),
    reasoningLevel: preferences.reasoningLevel,
    chatMode,
    persistedChatMode: preferences.chatMode,
    yoloEnabled: preferences.yolo[trustProfileForMode(chatMode)],
    yoloByMode: preferences.yolo,
    cliModeByRuntime: preferences.cliModeByRuntime,
    cliYoloByRuntime: preferences.cliYoloByRuntime,
  }
}

const sameSnapshot = (
  a: ConversationPreferencesSnapshot,
  b: ConversationPreferencesSnapshot,
): boolean =>
  (Object.keys(a) as (keyof ConversationPreferencesSnapshot)[]).every((key) =>
    Object.is(a[key], b[key]),
  )

/**
 * A chat view's window onto the conversation it shows. It owns no
 * preference: it follows `ConversationPreferencesStore` for the current
 * conversation, derives what the view needs, and forwards the user's changes
 * to the store under that conversation's id. One per chat view.
 */
export class ConversationPreferencesController {
  private conversationId: string
  private connected = false
  private unsubscribeStore: () => void = () => undefined
  private snapshot: ConversationPreferencesSnapshot
  private readonly listeners = new Set<Listener>()
  private readonly modelChangeListeners = new Set<ModelChangeListener>()

  constructor(
    conversationId: string,
    private readonly deps: ConversationPreferencesControllerDeps,
  ) {
    this.conversationId = conversationId
    this.snapshot = this.computeSnapshot()
    this.bind(conversationId)
  }

  getSnapshot = (): ConversationPreferencesSnapshot => this.snapshot

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /**
   * Fires when a command changed the conversation's model — picking one, or
   * choosing an assistant or entering a tool mode that brings its own — with
   * the reasoning level that came with it. The input draft carries its own
   * copy of the level and follows it.
   */
  onModelChanged = (listener: ModelChangeListener): (() => void) => {
    this.modelChangeListeners.add(listener)
    return () => {
      this.modelChangeListeners.delete(listener)
    }
  }

  /**
   * Follows the conversation the view now shows. Called while the view
   * renders, so it updates the snapshot React is about to read without
   * notifying anyone — a notification here would be a state update in the
   * middle of a render.
   */
  setActiveConversationId(conversationId: string): void {
    if (conversationId === this.conversationId) return
    this.bind(conversationId, { notify: false })
  }

  /** Re-derives the snapshot after settings or module availability changed. */
  refresh = (): void => {
    this.publish()
  }

  /**
   * Follows the store while the view is mounted; returns the disconnect.
   * Shaped for an effect, so a remount reconnects the same controller.
   */
  connect = (): (() => void) => {
    this.connected = true
    this.bind(this.conversationId)
    return () => {
      this.connected = false
      this.unsubscribeStore()
      this.unsubscribeStore = () => undefined
    }
  }

  // === Commands: the user's changes, for the conversation shown now ===

  selectAssistant = (
    assistantId: string,
    options?: { rememberAsDefault?: boolean },
  ): void => {
    this.runWithModelChange((id) =>
      this.deps.store.selectAssistant(id, assistantId, options),
    )
  }

  changeChatMode = (chatMode: ChatMode): void => {
    this.runWithModelChange((id) => this.deps.store.setChatMode(id, chatMode))
  }

  /**
   * `mode` is the selector card that was flipped, not necessarily the mode
   * that runs: Agent and Max each carry a switch of their own.
   */
  toggleYolo = (
    mode: ToolChatMode,
    enabled: boolean,
    options?: { acknowledgeFullAccess?: boolean },
  ): void => {
    this.run((id) => this.deps.store.setYolo(id, mode, enabled, options))
  }

  setModel = (modelId: string): void => {
    this.runWithModelChange((id) => this.deps.store.setModel(id, modelId))
  }

  setReasoningLevel = (reasoningLevel: ReasoningLevel): void => {
    this.run((id) => this.deps.store.setReasoningLevel(id, reasoningLevel))
  }

  /**
   * Gives a branch copy of the shown conversation the same preferences.
   * Returns the branch's reasoning level, for the new input draft.
   */
  forkConversation = (newConversationId: string): ReasoningLevel => {
    this.deps.store.fork(this.conversationId, newConversationId)
    return this.deps.store.get(newConversationId)!.reasoningLevel
  }

  // === Internals ===

  private bind(
    conversationId: string,
    { notify }: { notify: boolean } = { notify: true },
  ): void {
    this.unsubscribeStore()
    this.unsubscribeStore = () => undefined
    this.conversationId = conversationId
    if (this.connected) {
      this.unsubscribeStore = this.deps.store.subscribe(conversationId, () =>
        this.publish(),
      )
    }
    if (notify) {
      this.publish()
    } else {
      this.snapshot = this.computeSnapshot()
    }
    if (!this.deps.store.get(conversationId)) {
      void this.deps.store.open(conversationId).catch((error: unknown) => {
        console.error('[YOLO] Failed to open conversation preferences', {
          conversationId,
          error,
        })
      })
    }
  }

  /**
   * Runs a command once the conversation's preferences are in the store —
   * at once, except right after the view switched to a conversation whose
   * file is still being read.
   */
  private run(command: (conversationId: string) => void): void {
    const conversationId = this.conversationId
    if (this.deps.store.get(conversationId)) {
      command(conversationId)
      return
    }
    void this.deps.store
      .open(conversationId)
      .then(() => command(conversationId))
      .catch((error: unknown) => {
        console.error('[YOLO] Failed to change conversation preferences', {
          conversationId,
          error,
        })
      })
  }

  private runWithModelChange(command: (conversationId: string) => void): void {
    this.run((conversationId) => {
      const before = this.deps.store.get(conversationId)?.modelId
      command(conversationId)
      const after = this.deps.store.get(conversationId)
      if (after && after.modelId !== before) {
        this.modelChangeListeners.forEach((listener) =>
          listener(after.reasoningLevel),
        )
      }
    })
  }

  private computeSnapshot(): ConversationPreferencesSnapshot {
    const settings = this.deps.getSettings()
    // Until a stored conversation's file has been read, the view shows the
    // defaults it would get as a new conversation.
    const preferences =
      this.deps.store.get(this.conversationId) ??
      defaultConversationPreferences(settings)
    return snapshotFor(preferences, settings, this.deps.getModuleChatModes())
  }

  private publish(): void {
    const next = this.computeSnapshot()
    if (sameSnapshot(next, this.snapshot)) return
    this.snapshot = next
    this.listeners.forEach((listener) => listener())
  }
}
