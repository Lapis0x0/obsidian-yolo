import { ChatManager } from '../../database/json/chat/ChatManager'
import type { ChatConversation } from '../../database/json/chat/types'
import type { YoloSettings } from '../../settings/schema/setting.types'
import type { ReasoningLevel } from '../../types/reasoning'
import {
  type ChatMode,
  type ToolChatMode,
  isModuleChatMode,
  isToolChatMode,
  yoloPreferencePatch,
} from '../agent/chat-mode'
import type { CliChatMode } from '../cli-runtime/permission-profile'
import type { CliRuntimeId } from '../cli-runtime/types'

import {
  type ConversationPreferences,
  conversationPreferencesFileFields,
  defaultConversationPreferences,
  modelForAssistant,
  readConversationPreferences,
  reasoningLevelForModel,
} from './conversationPreferences'

export type ConversationPreferencesStoreDeps = {
  getSettings: () => YoloSettings
  setSettings: (settings: YoloSettings) => Promise<boolean>
  /** A repository for the conversation files under the current base dir. */
  getChatManager: () => ChatManager
}

type Listener = () => void

/** Preference fields are primitives or flat records of primitives. */
const samePreferenceValue = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) return true
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false
  const aRecord = a as Record<string, unknown>
  const bRecord = b as Record<string, unknown>
  const keys = Object.keys(aRecord)
  return (
    keys.length === Object.keys(bRecord).length &&
    keys.every((key) => Object.is(aRecord[key], bRecord[key]))
  )
}

/**
 * The one owner of every conversation's preferences, for as long as the
 * plugin runs: chat views render and change them through here, runs read
 * them from here, and two views showing one conversation see one value.
 *
 * A change is written to the conversation file at once (only the preference
 * fields, through `ChatManager.mutateChat`), not when the next message is
 * saved. A conversation without a file yet keeps its preferences here until
 * the file is created; every path that creates one asks `fileFields` for them.
 *
 * Choosing a preference in a conversation also makes it the default for new
 * conversations — except a module chat mode, which may be uninstalled later.
 */
export class ConversationPreferencesStore {
  private readonly entries = new Map<string, ConversationPreferences>()
  private readonly loading = new Map<string, Promise<ConversationPreferences>>()
  private readonly listeners = new Map<string, Set<Listener>>()
  private settingsTail: Promise<unknown> = Promise.resolve()

  constructor(private readonly deps: ConversationPreferencesStoreDeps) {}

  get(conversationId: string): ConversationPreferences | undefined {
    return this.entries.get(conversationId)
  }

  subscribe(conversationId: string, listener: Listener): () => void {
    let set = this.listeners.get(conversationId)
    if (!set) {
      set = new Set()
      this.listeners.set(conversationId, set)
    }
    set.add(listener)
    return () => {
      set.delete(listener)
      if (set.size === 0 && this.listeners.get(conversationId) === set) {
        this.listeners.delete(conversationId)
      }
    }
  }

  /**
   * The preferences of a conversation that may already be stored: read from
   * its file the first time, the defaults when it has none.
   */
  open(conversationId: string): Promise<ConversationPreferences> {
    const entry = this.entries.get(conversationId)
    if (entry) return Promise.resolve(entry)
    const pending = this.loading.get(conversationId)
    if (pending) return pending

    const load = this.deps
      .getChatManager()
      .findById(conversationId)
      .then((conversation) => {
        // Created or changed while the file was being read: that is newer.
        const current = this.entries.get(conversationId)
        if (current) return current
        const settings = this.deps.getSettings()
        const preferences = conversation
          ? readConversationPreferences(conversation, settings)
          : defaultConversationPreferences(settings)
        // Deleted while the file was being read: keep it forgotten.
        if (this.loading.get(conversationId) === load) {
          this.set(conversationId, preferences)
        }
        return preferences
      })
      .finally(() => {
        if (this.loading.get(conversationId) === load) {
          this.loading.delete(conversationId)
        }
      })
    this.loading.set(conversationId, load)
    return load
  }

  /** Starts a new conversation on the global defaults. */
  create(conversationId: string): ConversationPreferences {
    const existing = this.entries.get(conversationId)
    if (existing) return existing
    const preferences = defaultConversationPreferences(this.deps.getSettings())
    this.set(conversationId, preferences)
    return preferences
  }

  /** A copy of the conversation's preferences under a new conversation id. */
  fork(sourceConversationId: string, conversationId: string): void {
    this.set(conversationId, this.require(sourceConversationId))
  }

  /** The preference fields to write when the conversation's file is created. */
  fileFields(conversationId: string): Partial<ChatConversation> | undefined {
    const preferences = this.entries.get(conversationId)
    return preferences
      ? conversationPreferencesFileFields(preferences)
      : undefined
  }

  /** Forgets a deleted conversation. */
  drop(conversationId: string): void {
    this.entries.delete(conversationId)
    this.loading.delete(conversationId)
  }

  // === Commands ===

  /**
   * Switches the assistant, which brings its own model. `rememberAsDefault`
   * is off where a command runs an assistant for one conversation only and
   * must leave the user's default alone.
   */
  selectAssistant(
    conversationId: string,
    assistantId: string,
    options: { rememberAsDefault?: boolean } = {},
  ): void {
    const settings = this.deps.getSettings()
    const modelId = modelForAssistant(settings, assistantId)
    this.update(conversationId, {
      assistantId,
      modelId,
      reasoningLevel: reasoningLevelForModel(settings, modelId),
    })
    if (options.rememberAsDefault !== false) {
      this.rememberDefaults((current) =>
        current.currentAssistantId === assistantId
          ? current
          : { ...current, currentAssistantId: assistantId },
      )
    }
  }

  setModel(conversationId: string, modelId: string): void {
    this.update(conversationId, {
      modelId,
      reasoningLevel: reasoningLevelForModel(this.deps.getSettings(), modelId),
    })
  }

  /**
   * Also remembered for the model, so it comes back the next time it is
   * picked — unless `rememberAsDefault` is off, where the view puts back a
   * level the user did not choose just now.
   */
  setReasoningLevel(
    conversationId: string,
    reasoningLevel: ReasoningLevel,
    options: { rememberAsDefault?: boolean } = {},
  ): void {
    const { modelId } = this.require(conversationId)
    this.update(conversationId, { reasoningLevel })
    if (options.rememberAsDefault === false) return
    this.rememberDefaults((current) => {
      const remembered = current.chatOptions.reasoningLevelByModelId ?? {}
      if (!modelId || remembered[modelId] === reasoningLevel) return current
      return {
        ...current,
        chatOptions: {
          ...current.chatOptions,
          reasoningLevelByModelId: { ...remembered, [modelId]: reasoningLevel },
        },
      }
    })
  }

  setChatMode(conversationId: string, chatMode: ChatMode): void {
    const preferences = this.require(conversationId)
    const settings = this.deps.getSettings()
    // A tool mode runs on the assistant, so entering one adopts the
    // assistant's model — unless the user already picked a model of their own
    // in this conversation.
    const assistantModelId = settings.assistants.find(
      (assistant) => assistant.id === preferences.assistantId,
    )?.modelId
    const adoptAssistantModel =
      isToolChatMode(chatMode) &&
      !!assistantModelId &&
      preferences.modelId === settings.chatModelId &&
      settings.chatModels.some((model) => model.id === assistantModelId)
    this.update(conversationId, {
      chatMode,
      ...(adoptAssistantModel && assistantModelId
        ? {
            modelId: assistantModelId,
            reasoningLevel: reasoningLevelForModel(settings, assistantModelId),
          }
        : {}),
    })
    // A module may be uninstalled; the default must never point at one.
    if (!isModuleChatMode(chatMode)) {
      this.rememberDefaults((current) =>
        current.chatOptions.chatMode === chatMode
          ? current
          : {
              ...current,
              chatOptions: { ...current.chatOptions, chatMode },
            },
      )
    }
  }

  /**
   * Sets one tool mode's trust profile. Takes effect on the next tool call,
   * including one in a run already in progress.
   */
  setYolo(
    conversationId: string,
    mode: ToolChatMode,
    enabled: boolean,
    options: { acknowledgeFullAccess?: boolean } = {},
  ): void {
    const preferences = this.require(conversationId)
    this.update(conversationId, {
      yolo: { ...preferences.yolo, [mode]: enabled },
    })
    this.rememberDefaults((current) => {
      const patch = yoloPreferencePatch(mode, enabled)
      const unchanged =
        current.chatOptions[
          mode === 'max' ? 'maxYoloEnabled' : 'agentYoloEnabled'
        ] === enabled &&
        (!options.acknowledgeFullAccess ||
          current.chatOptions.fullAccessWarningConfirmed)
      if (unchanged) return current
      return {
        ...current,
        chatOptions: {
          ...current.chatOptions,
          ...patch,
          ...(options.acknowledgeFullAccess
            ? { fullAccessWarningConfirmed: true }
            : {}),
        },
      }
    })
  }

  /**
   * Sets a CLI runtime's mode and trust for the conversation. `mode` is
   * already what the runtime supports; Plan never auto-approves.
   */
  setCliMode(
    conversationId: string,
    runtimeId: CliRuntimeId,
    mode: CliChatMode,
    yoloEnabled: boolean,
  ): void {
    const preferences = this.require(conversationId)
    const yolo = mode === 'plan' ? false : yoloEnabled
    this.update(conversationId, {
      cliModeByRuntime: { ...preferences.cliModeByRuntime, [runtimeId]: mode },
      cliYoloByRuntime: { ...preferences.cliYoloByRuntime, [runtimeId]: yolo },
    })
    this.rememberDefaults((current) =>
      current.chatOptions.cliChatModeByRuntime?.[runtimeId] === mode &&
      current.chatOptions.cliAgentYoloEnabledByRuntime?.[runtimeId] === yolo
        ? current
        : {
            ...current,
            chatOptions: {
              ...current.chatOptions,
              cliChatModeByRuntime: {
                ...current.chatOptions.cliChatModeByRuntime,
                [runtimeId]: mode,
              },
              cliAgentYoloEnabledByRuntime: {
                ...current.chatOptions.cliAgentYoloEnabledByRuntime,
                [runtimeId]: yolo,
              },
            },
          },
    )
  }

  // === Internals ===

  private require(conversationId: string): ConversationPreferences {
    const preferences = this.entries.get(conversationId)
    if (!preferences) {
      throw new Error(
        `Conversation ${conversationId} has no preferences: open or create it first`,
      )
    }
    return preferences
  }

  private update(
    conversationId: string,
    patch: Partial<ConversationPreferences>,
  ): void {
    const current = this.require(conversationId)
    const changed = (
      Object.keys(patch) as (keyof ConversationPreferences)[]
    ).some((key) => !samePreferenceValue(current[key], patch[key]))
    if (!changed) return
    this.set(conversationId, { ...current, ...patch })
    this.persist(conversationId)
  }

  private set(
    conversationId: string,
    preferences: ConversationPreferences,
  ): void {
    this.entries.set(conversationId, preferences)
    this.listeners.get(conversationId)?.forEach((listener) => listener())
  }

  /**
   * Writes the conversation's current preferences onto its file, if it has
   * one. Read at write time, so a burst of changes lands as the last one.
   */
  private persist(conversationId: string): void {
    void this.deps
      .getChatManager()
      .mutateChat(conversationId, (current) => {
        const preferences = this.entries.get(conversationId)
        if (!current || !preferences) return null
        return ChatManager.applyUpdates(
          current,
          conversationPreferencesFileFields(preferences),
          // A preference is not conversation content: the list keeps its order.
          { touchUpdatedAt: false },
        )
      })
      .catch((error: unknown) => {
        console.error('[YOLO] Failed to save conversation preferences', {
          conversationId,
          error,
        })
      })
  }

  /** Settings updates run one after another, each on the latest settings. */
  private rememberDefaults(
    update: (settings: YoloSettings) => YoloSettings,
  ): void {
    this.settingsTail = this.settingsTail
      .catch(() => undefined)
      .then(async () => {
        const current = this.deps.getSettings()
        const next = update(current)
        if (next === current) return
        await this.deps.setSettings(next)
      })
      .catch((error: unknown) => {
        console.error('[YOLO] Failed to remember the default preference', error)
      })
  }
}
