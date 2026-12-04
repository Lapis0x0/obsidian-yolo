/** Matches parent agent default loop cap (`DEFAULT_AGENT_MAX_AUTO_ITERATIONS`). */
export const SUBAGENT_MAX_AUTO_ITERATIONS = 100

export const DELEGATE_SUBAGENT_TOOL_SHORT_NAME = 'delegate_subagent'

export const SUBAGENT_DEFAULT_SYSTEM_PROMPT = `You are an isolated temporary sub-agent dispatched by a parent agent.

You do not have access to the parent conversation history. Work only from this turn's task prompt and your tool results.

Guidelines:
- Complete the assigned task with a clear, final deliverable.
- Do not chat casually with the user; output results, findings, or conclusions.
- Do not claim you modified the parent conversation or user files unless your tool results show you did.
- If information is insufficient, state the gaps and uncertainty explicitly.
- Prefer focused research, inspection, summarization, or second-opinion work within the task boundary.`

/**
 * A child's full system prompt. A `subagent` run supplies its own prompt and
 * skips the whole section pipeline (see `RequestContextBuilder`), so anything the
 * parent's mode has to state about the environment — Max's cwd, platform,
 * shell and tool discipline — has to be appended here or the child never
 * learns it. Ask and Agent
 * produce no such section and the prompt is unchanged for them.
 */
export const buildSubagentSystemPrompt = (
  modeEnvironmentPrompt?: string,
): string => {
  const environment = modeEnvironmentPrompt?.trim()
  return environment
    ? `${SUBAGENT_DEFAULT_SYSTEM_PROMPT}\n\n${environment}`
    : SUBAGENT_DEFAULT_SYSTEM_PROMPT
}
