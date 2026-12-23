import { describe, expect, it } from 'vitest'
import {
  automaticFusionDecision,
  fusionModeFor,
  groupTitleFromPrompt,
  memberStateFromFacts,
  promptExcerpt,
  rollUpGroupStatus,
} from '../parallel-waggle-rollup'

const idle = { run: 'completed', pendingInteraction: false, descendantRunActive: false } as const

describe('Parallel Waggle rollup rules (ADR 0100)', () => {
  it('reads a member state from its Session', () => {
    expect(memberStateFromFacts(null)).toBe('preparing')
    expect(memberStateFromFacts({ ...idle, run: 'none' })).toBe('preparing')
    expect(memberStateFromFacts({ ...idle, run: 'active' })).toBe('running')
    expect(memberStateFromFacts({ ...idle, descendantRunActive: true })).toBe('running')
    expect(memberStateFromFacts({ ...idle, run: 'active', pendingInteraction: true })).toBe(
      'needs-you',
    )
    expect(memberStateFromFacts(idle)).toBe('done')
    expect(memberStateFromFacts({ ...idle, run: 'failed' })).toBe('failed')
    expect(memberStateFromFacts({ ...idle, run: 'stopped' })).toBe('stopped')
  })

  it('rolls states up: needs-you, running, done, failed', () => {
    expect(rollUpGroupStatus(['done', 'needs-you', 'running'])).toBe('needs-you')
    expect(rollUpGroupStatus(['done', 'preparing'])).toBe('running')
    expect(rollUpGroupStatus(['done', 'running'])).toBe('running')
    expect(rollUpGroupStatus(['done', 'failed', 'stopped'])).toBe('done')
    expect(rollUpGroupStatus(['failed', 'stopped'])).toBe('failed')
  })

  it('picks answers mode for Chats, non-Git folders, shared folders and unchanged Attempts', () => {
    const changed = [{ additions: 1, deletions: 0, files: 1 }, null]
    const base = {
      projectPath: '/p',
      baseCommit: 'abc',
      workspace: 'separate-worktrees',
      selectedDiffs: changed,
    } as const
    expect(fusionModeFor(base)).toBe('code')
    expect(fusionModeFor({ ...base, projectPath: null })).toBe('answers')
    expect(fusionModeFor({ ...base, baseCommit: null })).toBe('answers')
    expect(fusionModeFor({ ...base, workspace: 'shared-folder' })).toBe('answers')
    expect(
      fusionModeFor({ ...base, selectedDiffs: [{ additions: 0, deletions: 0, files: 0 }, null] }),
    ).toBe('answers')
  })

  it('starts the automatic Fusion only when every Attempt is finished, with two done', () => {
    expect(automaticFusionDecision([])).toEqual({ action: 'wait' })
    expect(automaticFusionDecision(['done', 'running'])).toEqual({ action: 'wait' })
    expect(automaticFusionDecision(['done', 'needs-you'])).toEqual({ action: 'wait' })
    expect(automaticFusionDecision(['done', 'failed', 'done'])).toEqual({
      action: 'start',
      attemptIndexes: [0, 2],
    })
    expect(automaticFusionDecision(['done', 'failed'])).toEqual({ action: 'skip' })
  })

  it('titles a group from its prompt', () => {
    expect(groupTitleFromPrompt('\n  Add the thing  \nmore', false)).toBe('Add the thing')
    expect(groupTitleFromPrompt('x'.repeat(200), false)).toHaveLength(80)
    expect(groupTitleFromPrompt('', true)).toBe('Attached files')
    expect(promptExcerpt('y'.repeat(900))).toHaveLength(400)
  })
})
