import { opencodeAgentProfile } from './profile'

describe('opencodeAgentProfile.resolveSessionModeId', () => {
  const resolve = (mode: 'agent' | 'plan', yoloEnabled: boolean) =>
    opencodeAgentProfile.resolveSessionModeId?.({ mode, yoloEnabled })

  /** `build` and `plan` are the session modes `opencode acp` advertises. */
  it('maps Plan mode to the read-only plan agent', () => {
    expect(resolve('plan', false)).toBe('plan')
    expect(resolve('plan', true)).toBe('plan')
  })

  /**
   * No mode approves more than `build`; YOLO answers OpenCode's remaining
   * permission prompts on the client's side instead.
   */
  it('keeps Agent mode on build, with or without YOLO', () => {
    expect(resolve('agent', false)).toBe('build')
    expect(resolve('agent', true)).toBe('build')
  })
})

describe('opencodeAgentProfile', () => {
  it('compacts through the agent’s own slash command', () => {
    expect(opencodeAgentProfile.compactCommand).toBe('/compact')
  })

  it('spells the product’s auto reasoning level as the agent’s default', () => {
    expect(opencodeAgentProfile.autoThoughtLevelValueId).toBe('default')
  })

  /** Logging in happens in the terminal (`opencode auth login`). */
  it('declares no authentication policy', () => {
    expect(opencodeAgentProfile.selectAuthMethod).toBeUndefined()
  })

  it('offers every advertised command except /compact', () => {
    const isSkill = opencodeAgentProfile.isSkillCommand
    expect(isSkill?.({ name: 'review', description: '' })).toBe(true)
    expect(isSkill?.({ name: 'grill-me', description: '' })).toBe(true)
    expect(isSkill?.({ name: 'compact', description: '' })).toBe(false)
  })
})
