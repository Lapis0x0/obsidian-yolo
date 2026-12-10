// Kept structurally in sync with `PersistedChatMode`
// (`src/core/agent/chat-mode.ts`) without
// importing it — `types/` stays a leaf module that `components/` depends on,
// never the reverse.
export type ConversationOverrideSettings = {
  chatMode?: 'ask' | 'agent' | 'max' | `module:${string}:${string}` | null
  /**
   * Per-mode YOLO trust profile. Agent and Max each own one; Ask has none and
   * reads Agent's. See `trustProfileForMode` for the single place that
   * decides which profile a mode reads and writes.
   */
  agentYoloEnabled?: boolean | null
  maxYoloEnabled?: boolean | null
  /** Per-conversation CLI capability mode, keyed like settings `cliChatModeByRuntime`. */
  cliChatModeByRuntime?: {
    'claude-code'?: 'agent' | 'plan' | null
    codex?: 'agent' | 'plan' | null
    hermes?: 'agent' | 'plan' | null
    pi?: 'agent' | 'plan' | null
    omp?: 'agent' | 'plan' | null
    grok?: 'agent' | 'plan' | null
    codebuddy?: 'agent' | 'plan' | null
    antigravity?: 'agent' | 'plan' | null
    opencode?: 'agent' | 'plan' | null
  } | null
  /** Per-conversation CLI YOLO flag, keyed like settings `cliAgentYoloEnabledByRuntime`. */
  cliAgentYoloEnabledByRuntime?: {
    'claude-code'?: boolean | null
    codex?: boolean | null
    hermes?: boolean | null
    pi?: boolean | null
    omp?: boolean | null
    grok?: boolean | null
    codebuddy?: boolean | null
    antigravity?: boolean | null
    opencode?: boolean | null
  } | null
}
