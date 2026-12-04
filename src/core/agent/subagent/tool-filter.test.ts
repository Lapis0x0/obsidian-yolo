import { getLocalFileToolServerName } from '../../mcp/localFileTools'
import { getToolName } from '../../mcp/tool-name-utils'
import { isToolBlockedForRunKind } from '../run-kind'

import { filterAllowedToolsForSubagent } from './tool-filter'

describe('subagent tool-filter', () => {
  const fsEdit = getToolName(getLocalFileToolServerName(), 'fs_edit')
  const delegate = getToolName(
    getLocalFileToolServerName(),
    'delegate_subagent',
  )
  const terminal = getToolName(getLocalFileToolServerName(), 'terminal_command')
  const askUser = getToolName(getLocalFileToolServerName(), 'ask_user_question')

  it('blocks recursive and interactive delegation tools by FQN', () => {
    expect(isToolBlockedForRunKind('subagent', delegate)).toBe(true)
    expect(isToolBlockedForRunKind('subagent', askUser)).toBe(true)
  })

  it('filters parent allowlist without blanket fs bans', () => {
    const parent = [
      fsEdit,
      delegate,
      terminal,
      askUser,
      'mcp_server__remote_tool',
    ]

    const filtered = filterAllowedToolsForSubagent(parent)
    expect(filtered).toEqual([fsEdit, terminal, 'mcp_server__remote_tool'])
  })

  it('treats a missing parent allowlist as no inherited tools', () => {
    expect(filterAllowedToolsForSubagent(undefined)).toEqual([])
  })

  it('does not filter approval-gated tools — those route to the parent UI', () => {
    // Tools that merely require approval (js_eval with caps, fs_edit in
    // review mode, etc.) are intentionally NOT in the deny-list. Their
    // approval requests bubble up to the SubagentCard's inline approval
    // block.
    const jsEval = getToolName(getLocalFileToolServerName(), 'js_eval')
    expect(isToolBlockedForRunKind('subagent', jsEval)).toBe(false)
    expect(filterAllowedToolsForSubagent([fsEdit, jsEval])).toEqual([
      fsEdit,
      jsEval,
    ])
  })
})
