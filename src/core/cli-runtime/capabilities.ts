import type { ChatRuntimeId, CliRuntimeId } from './types'

/**
 * Static "does this runtime support X" answers, consumed only for UI
 * visibility and entry guards. Process differences must stay inside each
 * runtime implementation — never branch behavior on these fields.
 *
 * Fields are inducted from the guards they replace; do not add a field
 * ahead of an actual guard that needs it.
 */
export type ChatRuntimeCapabilities = Readonly<{
  /** Shift+Tab plan-mode shortcut and plan/agent mode switching. */
  supportsPlanMode: boolean
  /** Shows the YOLO auto-approval toggle for this runtime. */
  showsYoloToggle: boolean
  /** Needs `warmConversationRuntime` before first use (codex only). */
  needsWarmup: boolean
  /** Loads provider-native skills into the skills picker. */
  hasNativeSkills: boolean
  /** Has a native MCP server status panel. */
  hasNativeMcpPanel: boolean
  /** Has a plugin manager surface (claude-code only). */
  hasPluginManagement: boolean
  /** Shows the assistant selector (yolo only). */
  hasAssistants: boolean
  /** Supports rewriting an already-sent user turn. */
  supportsMessageRewrite: boolean
  /**
   * Shows the `/` compact-context command. Hermes supports it through its
   * `/compress` slash command, sent as a plain ACP prompt (see
   * `AcpAgentProfile.compactCommand`); other ACP agents get it only once
   * their own profile supplies a compact command.
   */
  supportsContextCompaction: boolean
  /** Supports exporting the conversation to the vault (yolo only). */
  supportsVaultExport: boolean
  /** Subagent transcripts can be watched live, not just read once. */
  supportsSubagentWatch: boolean
  /** Shows the main-input model control and allows `@model` mentions. */
  supportsModelControl: boolean
  /** Shows the main-input reasoning-effort selector. */
  supportsReasoningSelect: boolean
  /** Main input skips its yolo-only image/model capability check. */
  skipsImageModelCapabilityCheck: boolean
  /** Main input accepts image attachments for this runtime. */
  supportsImageAttachments: boolean
  /** Main input allows queueing a message while a run is in flight. */
  supportsQueueWhileGenerating: boolean
}>

export const RUNTIME_CAPABILITIES: Record<
  ChatRuntimeId,
  ChatRuntimeCapabilities
> = {
  yolo: {
    supportsPlanMode: false,
    showsYoloToggle: true,
    needsWarmup: false,
    hasNativeSkills: false,
    hasNativeMcpPanel: false,
    hasPluginManagement: false,
    hasAssistants: true,
    supportsMessageRewrite: false,
    supportsContextCompaction: true,
    supportsVaultExport: true,
    supportsSubagentWatch: false,
    supportsModelControl: true,
    supportsReasoningSelect: true,
    skipsImageModelCapabilityCheck: false,
    supportsImageAttachments: true,
    supportsQueueWhileGenerating: true,
  },
  'claude-code': {
    supportsPlanMode: true,
    showsYoloToggle: true,
    needsWarmup: false,
    hasNativeSkills: true,
    hasNativeMcpPanel: true,
    hasPluginManagement: true,
    hasAssistants: false,
    supportsMessageRewrite: true,
    supportsContextCompaction: true,
    supportsVaultExport: false,
    supportsSubagentWatch: false,
    supportsModelControl: false,
    supportsReasoningSelect: false,
    skipsImageModelCapabilityCheck: true,
    supportsImageAttachments: true,
    supportsQueueWhileGenerating: false,
  },
  codex: {
    supportsPlanMode: false,
    showsYoloToggle: true,
    needsWarmup: true,
    hasNativeSkills: true,
    hasNativeMcpPanel: true,
    hasPluginManagement: false,
    hasAssistants: false,
    supportsMessageRewrite: true,
    supportsContextCompaction: true,
    supportsVaultExport: false,
    supportsSubagentWatch: true,
    supportsModelControl: false,
    supportsReasoningSelect: false,
    skipsImageModelCapabilityCheck: true,
    supportsImageAttachments: true,
    supportsQueueWhileGenerating: false,
  },
  hermes: {
    supportsPlanMode: false,
    showsYoloToggle: true,
    needsWarmup: false,
    hasNativeSkills: false,
    hasNativeMcpPanel: false,
    hasPluginManagement: false,
    hasAssistants: false,
    supportsMessageRewrite: false,
    supportsContextCompaction: true,
    supportsVaultExport: false,
    supportsSubagentWatch: false,
    supportsModelControl: false,
    supportsReasoningSelect: false,
    skipsImageModelCapabilityCheck: true,
    supportsImageAttachments: true,
    supportsQueueWhileGenerating: false,
  },
  pi: {
    supportsPlanMode: false,
    showsYoloToggle: true,
    needsWarmup: false,
    hasNativeSkills: false,
    hasNativeMcpPanel: false,
    hasPluginManagement: false,
    hasAssistants: false,
    supportsMessageRewrite: true,
    supportsContextCompaction: true,
    supportsVaultExport: false,
    supportsSubagentWatch: false,
    // The model/reasoning picker still shows for pi via CliRuntimeControls
    // (rendered unconditionally for every CLI runtime's main input) — these
    // two flags only gate the *yolo-native* ModelSelect/ReasoningSelect and
    // @model mention wiring, which is tied to YOLO's own model list and
    // would conflict with pi's provider-native models if turned on here.
    // Kept false, matching claude-code/codex.
    supportsModelControl: false,
    supportsReasoningSelect: false,
    skipsImageModelCapabilityCheck: true,
    supportsImageAttachments: true,
    supportsQueueWhileGenerating: false,
  },
  // oh-my-pi is a hard fork of pi speaking the same RPC protocol, so it
  // exposes exactly the same product surface — kept field-for-field identical
  // to `pi` above rather than guessing at extra capabilities.
  omp: {
    supportsPlanMode: false,
    showsYoloToggle: true,
    needsWarmup: false,
    hasNativeSkills: false,
    hasNativeMcpPanel: false,
    hasPluginManagement: false,
    hasAssistants: false,
    supportsMessageRewrite: true,
    supportsContextCompaction: true,
    supportsVaultExport: false,
    supportsSubagentWatch: false,
    supportsModelControl: false,
    supportsReasoningSelect: false,
    skipsImageModelCapabilityCheck: true,
    supportsImageAttachments: true,
    supportsQueueWhileGenerating: false,
  },
  // CodeBuddy Code speaks ACP with the fullest capability set of any agent
  // behind `AcpCliRuntime` so far: it advertises `loadSession`, image
  // prompts, and permission policies as ACP session modes — including a
  // `plan` one, which is why this is the first ACP runtime with plan mode
  // turned on. Rewrite stays off because ACP has no call for it, and the MCP
  // panel stays off because the generic ACP runtime has no status call for
  // it. Native skills are on: CodeBuddy marks which advertised commands are
  // skills (`isSkillCommand` in its profile).
  codebuddy: {
    supportsPlanMode: true,
    showsYoloToggle: true,
    needsWarmup: false,
    hasNativeSkills: true,
    hasNativeMcpPanel: false,
    hasPluginManagement: false,
    hasAssistants: false,
    supportsMessageRewrite: false,
    supportsContextCompaction: true,
    supportsVaultExport: false,
    supportsSubagentWatch: false,
    // Same reasoning as pi/claude-code: these two gate the *yolo-native*
    // model and reasoning pickers, which would conflict with CodeBuddy's own
    // model list. The CLI model picker still renders via CliRuntimeControls,
    // fed by whatever models the agent reports on `session/new`.
    supportsModelControl: false,
    supportsReasoningSelect: false,
    skipsImageModelCapabilityCheck: true,
    supportsImageAttachments: true,
    supportsQueueWhileGenerating: false,
  },
  grok: {
    supportsPlanMode: false,
    showsYoloToggle: false,
    needsWarmup: false,
    hasNativeSkills: false,
    hasNativeMcpPanel: false,
    hasPluginManagement: false,
    hasAssistants: false,
    supportsMessageRewrite: false,
    supportsContextCompaction: false,
    supportsVaultExport: false,
    supportsSubagentWatch: false,
    supportsModelControl: false,
    supportsReasoningSelect: false,
    skipsImageModelCapabilityCheck: true,
    supportsImageAttachments: false,
    supportsQueueWhileGenerating: false,
  },
  // The Antigravity CLI matches CodeBuddy's ACP surface — `loadSession`,
  // image prompts, a `plan` session mode, `/compact`, and native skills
  // (offered together with its own workflow commands, which it does not
  // tell apart — see its profile).
  antigravity: {
    supportsPlanMode: true,
    showsYoloToggle: true,
    needsWarmup: false,
    hasNativeSkills: true,
    hasNativeMcpPanel: false,
    hasPluginManagement: false,
    hasAssistants: false,
    supportsMessageRewrite: false,
    supportsContextCompaction: true,
    supportsVaultExport: false,
    supportsSubagentWatch: false,
    supportsModelControl: false,
    supportsReasoningSelect: false,
    skipsImageModelCapabilityCheck: true,
    supportsImageAttachments: true,
    supportsQueueWhileGenerating: false,
  },
  // OpenCode's ACP server has the same surface as Antigravity's: session
  // loading, image prompts, a `plan` mode, `/compact`, and skills listed
  // together with its own commands. It declares model, mode and reasoning
  // level as ACP config options.
  opencode: {
    supportsPlanMode: true,
    showsYoloToggle: true,
    needsWarmup: false,
    hasNativeSkills: true,
    hasNativeMcpPanel: false,
    hasPluginManagement: false,
    hasAssistants: false,
    supportsMessageRewrite: false,
    supportsContextCompaction: true,
    supportsVaultExport: false,
    supportsSubagentWatch: false,
    supportsModelControl: false,
    supportsReasoningSelect: false,
    skipsImageModelCapabilityCheck: true,
    supportsImageAttachments: true,
    supportsQueueWhileGenerating: false,
  },
}

/**
 * Single definition point for "is this a CLI runtime" — the identity check
 * that `activeRuntimeId !== 'yolo'` / `=== 'yolo'` comparisons were
 * reimplementing ad hoc across chat-view. Answers "which runtime", never
 * "what can it do" (see `RUNTIME_CAPABILITIES` for that). A type predicate
 * so callers keep the same `CliRuntimeId` narrowing a literal `!== 'yolo'`
 * comparison gave them.
 */
export const isCliRuntime = (
  runtimeId: ChatRuntimeId,
): runtimeId is CliRuntimeId => runtimeId !== 'yolo'
