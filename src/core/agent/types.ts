import type { AssistantToolApprovalMode } from '../../types/assistant.types'
import {
  ChatConversationCompactionLike,
  ChatConversationCompactionState,
  ChatMessage,
  ChatUserMessage,
} from '../../types/chat'
import { ChatModel } from '../../types/chat-model.types'
import type { NativeToolPolicy } from '../../types/llm/request'
import type { ChatProject } from '../../types/project.types'
import type { ProviderSessionAccessor } from '../../types/provider-session.types'
import { LLMProvider, LLMProviderApiType } from '../../types/provider.types'
import { ReasoningLevel } from '../../types/reasoning'
import type { ContextualInjection } from '../../utils/chat/contextual-injections'
import { RequestContextBuilder } from '../../utils/chat/requestContextBuilder'
import { BaseLLMProvider } from '../llm/base'
import type { ResponseDeliveryMode } from '../llm/responseDeliveryMode'
import { McpManager } from '../mcp/mcpManager'
import type { NativePathBoundary } from '../tools/native/paths'
import type { ChatModeCapabilityOverrides } from '../tools/types'

import type { ChatContextPolicy } from './chat-runtime-profiles'
import type { AutoContextCompactionInput } from './compaction'
import type { AgentRunKind } from './run-kind'
import type { RuntimeMode } from './runtime-mode-prompt'

export type AgentRuntimeSnapshot = {
  messages: ChatMessage[]
  compaction: ChatConversationCompactionState
  pendingCompactionAnchorMessageId: string | null
}

export type AgentRuntimeSubscribe = (snapshot: AgentRuntimeSnapshot) => void

export type AgentPendingUserMessageDrain = {
  messages: ChatUserMessage[]
  sourceUserMessageId: string
}

export type AgentRuntimeRunInput = {
  providerClient: BaseLLMProvider<LLMProvider>
  model: ChatModel
  /**
   * API protocol of the active provider. Used by the tool stub builder to
   * pick a schema that the provider accepts (Gemini's restricted OpenAPI
   * subset vs. the open `additionalProperties` form used by everyone else).
   */
  apiType?: LLMProviderApiType | null
  messages: ChatMessage[]
  requestMessages?: ChatMessage[]
  conversationId: string
  assistantId?: string
  branchId?: string
  sourceUserMessageId?: string
  branchLabel?: string
  /** Resume an interrupted assistant message during the first LLM turn. */
  continueAssistantMessageId?: string
  requestContextBuilder: RequestContextBuilder
  mcpManager: McpManager
  compaction?: ChatConversationCompactionLike | null
  abortSignal?: AbortSignal
  reasoningLevel?: ReasoningLevel
  requestParams?: {
    deliveryMode?: ResponseDeliveryMode
    temperature?: number
    top_p?: number
    max_tokens?: number
    primaryRequestTimeoutMs?: number
    streamFallbackRecoveryEnabled?: boolean
  }
  allowedToolNames?: string[]
  toolPreferences?: Record<
    string,
    {
      enabled?: boolean
      approvalMode?: AssistantToolApprovalMode
    }
  >
  /**
   * Per-capability enabled/approval state for built-in tools. Sibling to
   * `toolPreferences` above, which as of the `80_to_81` migration only
   * carries remote MCP tool state — built-in tool approval/enablement resolution
   * (`AgentToolGateway.resolveApprovalMode`/`isToolAllowed`) needs both.
   */
  builtinCapabilityPreferences?: Record<
    string,
    {
      enabled?: boolean
      approvalMode?: AssistantToolApprovalMode
    }
  >
  toolServerPreferences?: Record<
    string,
    {
      approvalMode?: AssistantToolApprovalMode
      disclosureMode?: 'always' | 'on_demand'
    }
  >
  workspaceScope?: {
    enabled: boolean
    include: string[]
    exclude: string[]
  }
  allowedSkillPaths?: string[]
  /**
   * The running chat mode's own capability grant (see
   * `ChatModeCapabilityOverride`). Reaches both `AgentToolGateway` and, via
   * it and `AgentLlmTurnExecutor`, `McpManager` — a capability the mode
   * forces on must be offered to the model *and* executable.
   */
  capabilityOverrides?: ChatModeCapabilityOverrides
  /**
   * Where the vault is and what `~` means, for the outside-the-vault
   * approval. Present only for a mode that enforces that boundary (Max).
   */
  vaultPathBoundary?: NativePathBoundary
  /**
   * What to stamp on a queued user message the run takes in mid-way. The
   * message that starts the run arrives already stamped by its caller.
   */
  contextualInjections?: ContextualInjection[]
  runtimeMode?: RuntimeMode
  /**
   * Environment facts the running mode states to the model (cwd, OS, shell,
   * date, tool discipline). Only Max supplies one — see
   * `buildMaxEnvironmentPrompt`. Rendered as its own `system.max-mode`
   * section, not folded into the persona or the capability prompt.
   */
  modeEnvironmentPrompt?: string
  /** Module chat mode persona, injected in place of assistant instructions. */
  modePersonaPrompt?: string
  /** The owning module id, for the persona injection's `module="..."` attribute. */
  modePersonaModuleId?: string
  /** Full running mode id (`module:<moduleId>:<modeId>`) — scopes skill
   * resolution to the mode's own declared skills. See
   * `ChatModeRuntime.moduleChatModeId`. Undefined for built-in modes. */
  moduleChatModeId?: string
  /**
   * Explicit context-assembly policy from `resolveChatModeRuntime`. Absent
   * (built-in modes) is equivalent to `{ useAssistant: true }` — every
   * consumer defaults accordingly, so omitting it never changes existing
   * behavior.
   */
  contextPolicy?: ChatContextPolicy
  /**
   * The project the conversation belongs to, fixed when the turn starts —
   * the same value `workspaceScope` was derived from, so the system prompt
   * and the tool gates always describe one project. It travels with the run
   * (continuations included) instead of being read from the view, which may
   * show another conversation by then.
   */
  project?: ChatProject | null
  geminiTools?: {
    useWebSearch?: boolean
    useUrlContext?: boolean
  }
  /**
   * Session handle for a provider that keeps a native session of its own (see
   * `LLMOptions.session`). Absent for every stateless provider and for runs
   * with no conversation record behind them.
   */
  session?: ProviderSessionAccessor
  /**
   * See `LLMOptions.nativeToolPolicy`. Read for each request, so it follows
   * the trust profile the same way `isToolApprovalBypassed` does.
   */
  nativeToolPolicy?: () => NativeToolPolicy
  /** Forced compaction threshold; absent turns it off for this run. */
  autoContextCompaction?: AutoContextCompactionInput
  /**
   * Optional hook called at every `llm_request` boundary inside the runtime
   * loop. Returns user messages that should be merged into the response stream
   * before the next LLM turn together with the visual-turn anchor they create.
   * Used to inject mid-run user messages enqueued by the service layer.
   * Returning null is a no-op.
   */
  drainPendingUserMessages?: () => AgentPendingUserMessageDrain | null
  /**
   * What kind of run this is, declared by its starter. Decides whether the
   * host assembles the system prompt or uses the caller's, and which tools the
   * run may never call. See `AgentRunKind`.
   */
  runKind: AgentRunKind
  /** Conversation whose approval state should be used for tool auto-execution. */
  toolApprovalConversationId?: string
  /** Terminal command prefixes rejected before execution or approval. */
  blockedCommandPrefixes?: string[]
  /**
   * Whether allowed tools run without per-tool approval (YOLO). Asked at
   * every approval decision rather than fixed when the run starts: the user
   * can turn YOLO off while a turn, a subagent it started, or a turn woken by
   * a background result is running, and the next tool call must ask. The
   * dangerous command prefix blocklist and global tool gates still apply.
   * Absent means every call is approved as usual.
   */
  isToolApprovalBypassed?: () => boolean
  /**
   * When true, the bash tool for this entire run is the structurally
   * read-only variant: mkdir/mv/rm/rmdir are unavailable (command not found)
   * regardless of approval tier. Set by callers that only granted a
   * read-only capability (see `src/core/modules/moduleAgent.ts`'s
   * `vault-read` module agent capability). Defaults to false.
   */
  bashReadOnly?: boolean
  /**
   * For module chat modes: full tool name → the mode's declared
   * `requiresApproval` for each of the mode's own tools. See
   * `ChatModeRuntime.moduleToolApprovalPolicies` — threaded through
   * unchanged to `AgentToolGateway`, which uses it to fix a persisted
   * `approvalPolicy` (and, for bash calls, `executionConstraints`) onto
   * every `ToolCallRequest` at creation time. Undefined for built-in modes.
   */
  moduleToolApprovalPolicies?: ReadonlyMap<string, boolean>
}

export type AgentRuntimeLoopConfig = {
  maxAutoIterations: number
}

export type AgentWorkerInbound =
  | {
      type: 'start'
      runId: string
      maxIterations: number
    }
  | {
      type: 'llm_result'
      runId: string
      hasToolCalls: boolean
      hasAssistantOutput: boolean
    }
  | {
      type: 'tool_result'
      runId: string
      hasPendingTools: boolean
      forceStopReason?: 'repeated_tool_failure' | 'repeated_read_call'
    }
  | {
      type: 'abort'
      runId: string
    }

export type AgentWorkerOutbound =
  | {
      type: 'llm_request'
      runId: string
      iteration: number
    }
  | {
      type: 'tool_phase'
      runId: string
    }
  | {
      type: 'done'
      runId: string
      reason:
        | 'completed'
        | 'max_iterations'
        | 'repeated_tool_failure'
        | 'repeated_read_call'
        | 'aborted'
    }
  | {
      type: 'error'
      runId: string
      error: string
    }
