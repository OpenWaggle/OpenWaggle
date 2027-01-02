import type { GitStatusSummary } from '@shared/types/git'
import { describe, expect, it } from 'vitest'
import { commentsMatchLocalLines } from '../useDiffPanelLocalActions'

function status(overrides: Partial<GitStatusSummary> = {}) {
  return {
    branch: 'feature',
    additions: 0,
    deletions: 0,
    filesChanged: 0,
    changedFiles: [],
    clean: true,
    ahead: 0,
    behind: 0,
    hasUpstream: true,
    ...overrides,
  } satisfies GitStatusSummary
}

describe('commentsMatchLocalLines', () => {
  it('places comments when the branch is level with its upstream and the tree is clean', () => {
    expect(commentsMatchLocalLines('all', status())).toBe(true)
    expect(commentsMatchLocalLines('branch', status())).toBe(true)
  })

  it('holds comments back once local commits or the upstream moved the head', () => {
    expect(commentsMatchLocalLines('branch', status({ ahead: 1 }))).toBe(false)
    expect(commentsMatchLocalLines('branch', status({ behind: 2 }))).toBe(false)
  })

  it('holds comments back when uncommitted edits shift lines, except on the committed Branch scope', () => {
    expect(commentsMatchLocalLines('all', status({ clean: false }))).toBe(false)
    expect(commentsMatchLocalLines('unstaged', status({ clean: false }))).toBe(false)
    expect(commentsMatchLocalLines('branch', status({ clean: false }))).toBe(true)
  })

  it('holds comments back when the branch tracks nothing, so ahead and behind say nothing', () => {
    expect(commentsMatchLocalLines('branch', status({ hasUpstream: false }))).toBe(false)
  })

  it('never places comments on a Turn diff or without a status', () => {
    expect(commentsMatchLocalLines('turn', status())).toBe(false)
    expect(commentsMatchLocalLines('all', null)).toBe(false)
  })
})
