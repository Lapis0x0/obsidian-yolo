import type { Assistant } from '../../types/assistant.types'
import type { ChatMessage } from '../../types/chat'
import type { ChatProject } from '../../types/project.types'

import type { RunWorkspaceScope } from './workspaceScope'

/**
 * Chat and Agent runtimes both inherit workspace scope from the selected assistant
 * so restricted Chat tools (e.g. bash) respect the same boundaries as Agent.
 *
 * Inside a project the project's scope replaces the assistant's outright —
 * no intersection, so an assistant's own scope never narrows a project. It is
 * tagged with the project id so the gates exempt the project's memory.
 *
 * Files and folders the user @-referenced anywhere in `messages` are granted
 * to the run (`RunWorkspaceScope.grantedPaths`): the @ menu offers the whole
 * vault, and a referenced path the agent then cannot open would contradict
 * the user's explicit hand-off.
 */
export function resolveWorkspaceScopeForRuntimeInput(
  assistant: Assistant | null | undefined,
  project?: ChatProject | null,
  messages?: readonly ChatMessage[],
): RunWorkspaceScope | undefined {
  const scope: RunWorkspaceScope | undefined = project
    ? { ...project.workspaceScope, projectId: project.id }
    : assistant?.workspaceScope
  if (!scope?.enabled || !messages) return scope
  const grantedPaths = collectReferencedVaultPaths(messages)
  return grantedPaths.length > 0 ? { ...scope, grantedPaths } : scope
}

function collectReferencedVaultPaths(
  messages: readonly ChatMessage[],
): string[] {
  const paths = new Set<string>()
  for (const message of messages) {
    if (message.role !== 'user') continue
    for (const mentionable of message.mentionables) {
      if (mentionable.type === 'file') paths.add(mentionable.file.path)
      else if (mentionable.type === 'folder') {
        paths.add(mentionable.folder.path)
      }
    }
  }
  return [...paths]
}
