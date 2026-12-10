import { antigravityAgentProfile } from './profile'

describe('antigravityAgentProfile.resolveSessionModeId', () => {
  const resolve = (mode: 'agent' | 'plan', yoloEnabled: boolean) =>
    antigravityAgentProfile.resolveSessionModeId?.({ mode, yoloEnabled })

  /** The ids below are the session modes `agy acp` advertises. */
  it('puts Agent mode on the edits-approved policy', () => {
    expect(resolve('agent', false)).toBe('accept-edits')
  })

  /**
   * Skipping every approval is only a process-wide launch flag, so YOLO
   * takes the most permissive mode a single session can switch to.
   */
  it('puts YOLO on the auto policy', () => {
    expect(resolve('agent', true)).toBe('auto')
  })

  it('maps Plan mode to the agent’s own plan policy', () => {
    expect(resolve('plan', false)).toBe('plan')
  })

  it('keeps Plan mode on plan even if a caller passes YOLO alongside it', () => {
    expect(resolve('plan', true)).toBe('plan')
  })
})

describe('antigravityAgentProfile', () => {
  it('compacts through the agent’s own slash command', () => {
    expect(antigravityAgentProfile.compactCommand).toBe('/compact')
  })

  /**
   * Signing in with Google finishes in a browser, so the runtime never calls
   * `authenticate` and rides on the credential the CLI already cached.
   */
  it('declares no authentication policy', () => {
    expect(antigravityAgentProfile.selectAuthMethod).toBeUndefined()
  })

  /**
   * Its skills and workflow commands arrive in one undistinguished list, so
   * all of them are offered except the compaction the product drives itself.
   */
  it('offers every advertised command except /compact', () => {
    const isSkill = antigravityAgentProfile.isSkillCommand
    expect(isSkill?.({ name: 'goal', description: '' })).toBe(true)
    expect(isSkill?.({ name: 'my-skill', description: '' })).toBe(true)
    expect(isSkill?.({ name: 'compact', description: '' })).toBe(false)
  })
})
