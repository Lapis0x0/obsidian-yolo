import { App, Notice } from 'obsidian'
import {
  Dispatch,
  MutableRefObject,
  SetStateAction,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { v4 as uuidv4 } from 'uuid'

import { usePlugin } from '../../contexts/plugin-context'
import type { ChatMode, ToolChatMode } from '../../core/agent/chat-mode'
import {
  type ChatRuntimeId,
  type CliChatMode,
  type CliConversationController,
  type CliRuntimeId,
  type CliRuntimeModel,
  type CliRuntimeScope,
} from '../../core/cli-runtime'
import type { YoloSettings } from '../../settings/schema/setting.types'
import { AcknowledgementModal } from '../modals/AcknowledgementModal'

import {
  beginChatRuntimeNavigation,
  registerCliConversationProfileId,
  resolveChatRuntimeId,
} from './cliChatIntegration'
import {
  type CliModePreference,
  type PrePlanCliModeEntry,
  resolveCliModePreference,
  resolveCliRuntimePreference,
} from './cliRuntimePreferences'
import { ConversationPreferencesController } from './ConversationPreferencesController'

function useLatestRef<T>(value: T) {
  const ref = useRef(value)
  ref.current = value
  return ref
}

/**
 * `handleRuntimeChange` 的运行时切换编排与 CLI 编排 hook（在本 hook 之后
 * 才调用）纠缠——这部分不是「偏好」的所有权问题，是 hooks 顺序本身的
 * 依赖倒置。继续用
 * 与 `useChatInputController.lateStateRef` 相同的惯例经 late ref 注入，
 * 但只承载 CLI 编排相关的量——偏好七件套已经改由
 * `ConversationPreferencesController` 直接持有,不再需要 late 绑定。
 */
export type CliRuntimeSwitchLateState = {
  cliPreferenceSettingsRef: MutableRefObject<YoloSettings>
  cliModelCatalog: ReadonlyMap<CliRuntimeId, readonly CliRuntimeModel[]>
  setCliConversationController: Dispatch<
    SetStateAction<CliConversationController | null>
  >
  setCliConversationId: Dispatch<SetStateAction<string | null>>
  setCliChatMode: Dispatch<SetStateAction<CliChatMode>>
  setCliYoloEnabled: Dispatch<SetStateAction<boolean>>
  setHermesProfileId: Dispatch<SetStateAction<string | undefined>>
  transitionCliSession: (
    action: (isCurrent: () => boolean) => void | Promise<void>,
  ) => Promise<boolean>
  activeHistoryConversationId: string
}

/**
 * Which conversation a switch to a CLI runtime lands on: by default the
 * scope's selected one for that runtime, or a brand-new one when
 * `newConversation` is set. `profileId` is the Hermes profile it runs under;
 * undefined means the default profile.
 */
export type CliConversationTarget = {
  newConversation?: boolean
  profileId?: string
}

export type UseChatRuntimePreferencesParams = {
  app: App
  t: (keyPath: string, fallback?: string) => string
  settings: YoloSettings
  setSettings: (settings: YoloSettings) => Promise<boolean>
  cliRuntimeScope: CliRuntimeScope | undefined
  cliRuntimeAvailable: boolean
  chatMountedRef: MutableRefObject<boolean>

  // 运行时切换初始值：仅首次渲染读取
  seededActiveRuntimeId: ChatRuntimeId | undefined
  /** The CLI conversation a rebuilt view resumes, whose CLI mode it shows. */
  seededCliConversationId: string | null | undefined
  hasInitialConversationId: boolean

  // 会话身份——由 Chat.tsx 持有，本 hook 调用时已可用
  currentConversationId: string
}

/**
 * 运行时切换（requestedRuntimeId/handleRuntimeChange）+ 当前对话偏好的订阅
 * 与命令转发。
 *
 * 偏好的唯一持有者是 core 的 `ConversationPreferencesStore`。本 hook 用
 * `ConversationPreferencesController`（每个视图一个）跟随当前对话：订阅它
 * 的快照，把用户操作转发成仓库命令。运行时切换（`handleRuntimeChange`）与
 * CLI 编排 hook 的产出纠缠，仍经局限于 CLI 编排量的 late ref
 * （`CliRuntimeSwitchLateState`）。
 */
export function useChatRuntimePreferences({
  app,
  t,
  settings,
  setSettings,
  cliRuntimeScope,
  cliRuntimeAvailable,
  chatMountedRef,
  seededActiveRuntimeId,
  seededCliConversationId,
  hasInitialConversationId,
  currentConversationId,
}: UseChatRuntimePreferencesParams) {
  const plugin = usePlugin()
  const preferencesStore = plugin.getConversationPreferencesStore()
  const preferredCliRuntimeId =
    settings.chatOptions.lastCliRuntimeId ?? 'claude-code'
  const preferredRuntimeId: ChatRuntimeId =
    settings.chatOptions.lastChatSurface === 'cli'
      ? preferredCliRuntimeId
      : 'yolo'
  const initialActiveRuntimeId = resolveChatRuntimeId({
    requestedRuntimeId:
      seededActiveRuntimeId ??
      (hasInitialConversationId ? 'yolo' : preferredRuntimeId),
    hasCliRuntimeScope: cliRuntimeScope !== undefined,
    cliRuntimeAvailable,
  })
  const [requestedRuntimeId, setRequestedRuntimeId] = useState<ChatRuntimeId>(
    initialActiveRuntimeId,
  )
  const activeRuntimeId = resolveChatRuntimeId({
    requestedRuntimeId,
    hasCliRuntimeScope: cliRuntimeScope !== undefined,
    cliRuntimeAvailable,
  })
  const activeRuntimeIdRef = useLatestRef(activeRuntimeId)
  const lastCliRuntimeIdRef = useRef<CliRuntimeId>(
    initialActiveRuntimeId === 'yolo'
      ? preferredCliRuntimeId
      : initialActiveRuntimeId,
  )
  const initialCliModePreference: CliModePreference = resolveCliModePreference(
    settings,
    initialActiveRuntimeId === 'yolo'
      ? preferredCliRuntimeId
      : initialActiveRuntimeId,
    seededCliConversationId
      ? preferencesStore.get(seededCliConversationId)
      : null,
  )
  const prePlanCliModeByConversationRef = useRef(
    new Map<string, PrePlanCliModeEntry>(),
  )
  const cliModeRequestGenerationRef = useRef(0)
  const runtimeNavigationGenerationRef = useRef(0)

  const persistChatRuntimePreference = useCallback(
    (runtimeId: ChatRuntimeId) => {
      const lastChatSurface = runtimeId === 'yolo' ? 'chat' : 'cli'
      const lastCliRuntimeId =
        runtimeId === 'yolo'
          ? (settings.chatOptions.lastCliRuntimeId ?? 'claude-code')
          : runtimeId
      if (
        settings.chatOptions.lastChatSurface === lastChatSurface &&
        settings.chatOptions.lastCliRuntimeId === lastCliRuntimeId
      ) {
        return
      }
      void setSettings({
        ...settings,
        chatOptions: {
          ...settings.chatOptions,
          lastChatSurface,
          lastCliRuntimeId,
        },
      })
    },
    [setSettings, settings],
  )

  // === 当前对话的偏好：持有者是 ConversationPreferencesStore ===

  const settingsRef = useLatestRef(settings)
  const moduleChatModeRegistry = plugin.getModuleChatModeRegistry()
  const controllerRef = useRef<ConversationPreferencesController>()
  const preferencesController = (controllerRef.current ??=
    new ConversationPreferencesController(currentConversationId, {
      store: preferencesStore,
      getSettings: () => settingsRef.current,
      getModuleChatModes: moduleChatModeRegistry.getSnapshot,
    }))
  preferencesController.setActiveConversationId(currentConversationId)

  // What the snapshot derives from besides the stored preferences: the
  // assistants and models that exist, and which module modes are available.
  useEffect(() => {
    preferencesController.refresh()
  }, [preferencesController, settings])
  useEffect(
    () => moduleChatModeRegistry.subscribe(preferencesController.refresh),
    [moduleChatModeRegistry, preferencesController],
  )
  useEffect(() => preferencesController.connect(), [preferencesController])

  const preferencesSnapshot = useSyncExternalStore(
    preferencesController.subscribe,
    preferencesController.getSnapshot,
  )

  const handleConversationAssistantSelect = useCallback(
    (assistantId: string) => {
      preferencesController.selectAssistant(assistantId)
    },
    [preferencesController],
  )

  const handleChatModeChange = useCallback(
    (nextMode: ChatMode) => {
      preferencesController.changeChatMode(nextMode)
    },
    [preferencesController],
  )

  // `mode` 是被拨动的那张卡片，不一定是当前模式——Agent 与 Max 卡片各自
  // 带一个开关。首次「完全访问」确认弹窗保护的是「第一次打开 YOLO」这件
  // 事本身，与在哪张卡片上打开无关，因此两者都要弹。
  const handleYoloChange = useCallback(
    (mode: ToolChatMode, enabled: boolean) => {
      if (enabled && !settings.chatOptions.fullAccessWarningConfirmed) {
        new AcknowledgementModal(app, {
          title: t(
            'chatMode.fullAccessWarning.title',
            'Please confirm before enabling YOLO Mode',
          ),
          messages: [
            t(
              'chatMode.fullAccessWarning.description',
              'YOLO Mode auto-approves all tool calls, including file edits and terminal commands. Review the risks before continuing:',
            ),
          ],
          items: [
            t(
              'chatMode.fullAccessWarning.permission',
              'Tools run without per-call approval. Dangerous command prefixes are still blocked.',
            ),
            t(
              'chatMode.fullAccessWarning.cost',
              'Autonomous runs may consume significant model resources and incur higher costs.',
            ),
            t(
              'chatMode.fullAccessWarning.backup',
              'Back up important content in advance to avoid unintended changes.',
            ),
          ],
          checkboxLabel: t(
            'chatMode.fullAccessWarning.checkbox',
            'I understand the risks above and accept responsibility for proceeding',
          ),
          cancelText: t('chatMode.fullAccessWarning.cancel', 'Cancel'),
          confirmText: t(
            'chatMode.fullAccessWarning.confirm',
            'Continue with YOLO Mode',
          ),
          confirmTone: 'warning',
          onConfirm: () => {
            preferencesController.toggleYolo(mode, true, {
              acknowledgeFullAccess: true,
            })
          },
        }).open()
        return
      }

      preferencesController.toggleYolo(mode, enabled)
    },
    [app, preferencesController, settings, t],
  )

  // === handleRuntimeChange：与 CLI 编排 hook 的产出纠缠，保留局限于 CLI
  // 编排量的 late ref（不再承载偏好七件套）===
  const cliRuntimeSwitchLateStateRef = useRef<CliRuntimeSwitchLateState | null>(
    null,
  )
  const getCliLate = useCallback((): CliRuntimeSwitchLateState => {
    const late = cliRuntimeSwitchLateStateRef.current
    if (!late) {
      throw new Error(
        '[YOLO] useChatRuntimePreferences: accessed CLI runtime state before Chat.tsx hydrated cliRuntimeSwitchLateStateRef',
      )
    }
    return late
  }, [])

  const handleRuntimeChange = useCallback(
    (runtimeId: ChatRuntimeId, target: CliConversationTarget = {}) => {
      if (runtimeId === activeRuntimeId) return
      if (runtimeId !== 'yolo' && (!cliRuntimeScope || !cliRuntimeAvailable)) {
        return
      }
      const cliLate = getCliLate()
      cliModeRequestGenerationRef.current += 1
      const isLatestNavigation = beginChatRuntimeNavigation(
        runtimeNavigationGenerationRef,
        () => chatMountedRef.current,
      )

      const applyRuntimeChange = () => {
        if (!isLatestNavigation()) return
        if (runtimeId === 'yolo') {
          activeRuntimeIdRef.current = 'yolo'
          setRequestedRuntimeId('yolo')
          persistChatRuntimePreference('yolo')
          return
        }
        if (!cliRuntimeScope) return
        // The controller the switch lands on becomes the view's current one
        // directly. Picking a throwaway first and replacing it right after
        // would let the effects keyed on the current controller start work on
        // one whose runtime is disposed before that work runs.
        const { newConversation = false, profileId } = target
        const controller = newConversation
          ? cliRuntimeScope.createConversationRuntime(runtimeId, profileId)
          : cliRuntimeScope.selectConversationRuntime(runtimeId, profileId)
        if (!controller.getSnapshot().sessionRef) {
          if (profileId) registerCliConversationProfileId(controller, profileId)
          controller.stageConfiguration(
            resolveCliRuntimePreference(
              cliLate.cliPreferenceSettingsRef.current,
              runtimeId,
              cliLate.cliModelCatalog.get(runtimeId) ?? [],
            ),
          )
        }
        if (runtimeId === 'hermes') cliLate.setHermesProfileId(profileId)
        const nextCliConversationId = uuidv4()
        const nextCliPreferences = preferencesStore.create(
          nextCliConversationId,
        )
        cliLate.setCliConversationController(controller)
        cliLate.setCliConversationId(nextCliConversationId)
        lastCliRuntimeIdRef.current = runtimeId
        activeRuntimeIdRef.current = runtimeId
        setRequestedRuntimeId(runtimeId)
        persistChatRuntimePreference(runtimeId)
        const modePreference = resolveCliModePreference(
          cliLate.cliPreferenceSettingsRef.current,
          runtimeId,
          nextCliPreferences,
        )
        cliLate.setCliChatMode(modePreference.mode)
        cliLate.setCliYoloEnabled(modePreference.yoloEnabled)
      }

      if (activeRuntimeId === 'yolo') {
        try {
          applyRuntimeChange()
        } catch (error) {
          new Notice(
            t(
              'chat.cliSurface.runtimeError',
              'Could not start the CLI runtime: {message}',
            ).replace(
              '{message}',
              error instanceof Error ? error.message : String(error),
            ),
          )
        }
        return
      }

      void cliLate.transitionCliSession((isCurrent) => {
        if (!isCurrent() || !isLatestNavigation()) return
        applyRuntimeChange()
      })
    },
    [
      activeRuntimeId,
      chatMountedRef,
      cliRuntimeAvailable,
      cliRuntimeScope,
      getCliLate,
      persistChatRuntimePreference,
      preferencesStore,
      t,
    ],
  )

  return {
    // 运行时切换状态
    activeRuntimeId,
    activeRuntimeIdRef,
    setRequestedRuntimeId,
    lastCliRuntimeIdRef,
    initialActiveRuntimeId,
    initialCliModePreference,
    cliModeRequestGenerationRef,
    prePlanCliModeByConversationRef,
    runtimeNavigationGenerationRef,
    handleRuntimeChange,

    // 当前对话的偏好（持有者是 ConversationPreferencesStore）
    conversationModelId: preferencesSnapshot.conversationModelId,
    conversationAssistantId: preferencesSnapshot.conversationAssistantId,
    reasoningLevel: preferencesSnapshot.reasoningLevel,
    chatMode: preferencesSnapshot.chatMode,
    persistedChatMode: preferencesSnapshot.persistedChatMode,
    yoloEnabled: preferencesSnapshot.yoloEnabled,
    yoloByMode: preferencesSnapshot.yoloByMode,

    // 跟随当前对话的控制器：用户的偏好修改经它转发给仓库
    preferencesController,
    persistChatRuntimePreference,
    handleConversationAssistantSelect,
    handleChatModeChange,
    handleYoloChange,
    onModelChanged: preferencesController.onModelChanged,

    // CLI 编排相关 late ref（仅 handleRuntimeChange 使用；偏好七件套已不
    // 再经 late 绑定）
    cliRuntimeSwitchLateStateRef,
  }
}
