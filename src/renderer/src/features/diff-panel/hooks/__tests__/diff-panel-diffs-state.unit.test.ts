import type { GitFileDiff } from '@shared/types/git'
import { beforeEach, describe, expect, it } from 'vitest'
import { WorkingPath } from '@shared/types/brand'
import { announceWorkingTreeChanged } from '@/features/git/lib'
import {
  diffScopeKey,
  forgetLoadedDiffs,
  initialDiffState,
  rememberDiffs,
} from '../diff-panel-diffs-state'

const MIB = 1024 * 1024
const UNSTAGED = { kind: 'unstaged' } as const

/** A one-file diff whose patch holds `units` UTF-16 code units. */
function diffOf(units: number) {
  const file: GitFileDiff = { path: 'big.ts', additions: 1, deletions: 0, diff: 'x'.repeat(units) }
  return { fileDiffs: [file], resolvedBaseRef: null, automaticFellBackToWorkingTree: false }
}

function keyOf(workingPath: string, selection: Parameters<typeof diffScopeKey>[1] = UNSTAGED) {
  return diffScopeKey(workingPath, selection) ?? ''
}

function isRemembered(key: string) {
  return !initialDiffState(key).isLoading
}

/*
 * #547: the per-scope diff memory kept 16 whole diffs with no bound on their size, and kept a
 * diff after the commit that made it wrong, so a revisit painted files that no longer differed.
 */
describe('remembered diffs', () => {
  beforeEach(() => {
    forgetLoadedDiffs()
  })

  it('drops the oldest diffs once the remembered text passes 16 MiB', () => {
    rememberDiffs(keyOf('/oldest'), diffOf(6 * MIB))
    rememberDiffs(keyOf('/middle'), diffOf(6 * MIB))
    rememberDiffs(keyOf('/newest'), diffOf(6 * MIB))

    expect(isRemembered(keyOf('/oldest'))).toBe(false)
    expect(isRemembered(keyOf('/middle'))).toBe(true)
    expect(isRemembered(keyOf('/newest'))).toBe(true)
  })

  it('does not remember a single diff over the cap, and forgets what that scope showed before', () => {
    rememberDiffs(keyOf('/repo'), diffOf(1))
    rememberDiffs(keyOf('/other'), diffOf(1))

    rememberDiffs(keyOf('/repo'), diffOf(16 * MIB + 1))

    expect(initialDiffState(keyOf('/repo'))).toMatchObject({ isLoading: true, fileDiffs: [] })
    expect(isRemembered(keyOf('/other'))).toBe(true)
  })

  it('counts a scope remembered again once, at its new size', () => {
    rememberDiffs(keyOf('/repo'), diffOf(10 * MIB))
    rememberDiffs(keyOf('/repo'), diffOf(1))
    rememberDiffs(keyOf('/other'), diffOf(10 * MIB))

    expect(isRemembered(keyOf('/repo'))).toBe(true)
    expect(isRemembered(keyOf('/other'))).toBe(true)
  })

  it('forgets every scope of a working path the app changed, and only that path', () => {
    rememberDiffs(keyOf('/repo'), diffOf(1))
    rememberDiffs(keyOf('/repo', { kind: 'branch', baseRef: 'main' }), diffOf(1))
    rememberDiffs(keyOf('/repo-2'), diffOf(1))

    announceWorkingTreeChanged(WorkingPath('/repo'))

    expect(isRemembered(keyOf('/repo'))).toBe(false)
    expect(isRemembered(keyOf('/repo', { kind: 'branch', baseRef: 'main' }))).toBe(false)
    expect(isRemembered(keyOf('/repo-2'))).toBe(true)
  })
})
