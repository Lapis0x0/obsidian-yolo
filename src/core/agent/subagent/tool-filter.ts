import { isToolBlockedForRunKind } from '../run-kind'

/**
 * Intersect parent-allowed tools with what a `subagent` run may call (see
 * `RUN_KIND_RULES` in `run-kind.ts`: no recursive delegation, nobody to ask).
 * Parent enablement, approval mode, and workspace scope still apply downstream.
 *
 * Tools that merely require approval (`js_eval` with high-risk caps, `fs_edit`
 * in review mode, etc.) are not filtered here — their approval requests route
 * to the parent conversation's SubagentCard.
 */
export function filterAllowedToolsForSubagent(
  parentAllowedToolNames: string[] | undefined,
): string[] {
  if (!parentAllowedToolNames) {
    return []
  }

  return parentAllowedToolNames.filter(
    (name) => !isToolBlockedForRunKind('subagent', name),
  )
}
