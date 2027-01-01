import type { GitFileDiff } from '@shared/types/git'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  diffPanelReducer,
  diffScopeKey,
  forgetDiffsOfTree,
  forgetLoadedDiffs,
  initialDiffState,
  rememberDiffs,
} from '../diff-panel-diffs-state'

const MIB = 1024 * 1024
const UNSTAGED = { kind: 'unstaged' } as const

/** A one-file diff whose patch holds `units` UTF-16 code units. */
function diffOf(units: number) {
  const file: GitFileDiff = { path: 'big.ts', additions: 1, deletions: 0, diff: 'x'.repeat(units) }
  return {
    fileDiffs: [file],
    resolvedBaseRef: null,
    automaticFellBackToWorkingTree: false,
    showsWorkingTree: false,
    untrackedNotListed: 0,
    untrackedUnavailable: false,
  }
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

  /*
   * Main broadcasts after every mutation it runs: a commit, revert or stage, a checkout, a save.
   * It names the path it was given, plus any cached path of the same tree.
   */
  it.each([
    { changed: '/repo', remembered: '/repo', forgotten: true },
    { changed: '/repo/', remembered: '/repo', forgotten: true },
    { changed: '/repo', remembered: '/repo/packages/app', forgotten: true },
    { changed: '/repo-2', remembered: '/repo', forgotten: false },
    { changed: '/wt/repo/session-1', remembered: '/repo', forgotten: false },
  ])(
    'a change broadcast for $changed forgets every scope of $remembered: $forgotten',
    ({ changed, remembered, forgotten }) => {
      rememberDiffs(keyOf(remembered), diffOf(1))
      rememberDiffs(keyOf(remembered, { kind: 'branch', baseRef: 'main' }), diffOf(1))

      forgetDiffsOfTree(changed)

      expect(isRemembered(keyOf(remembered))).toBe(!forgotten)
      expect(isRemembered(keyOf(remembered, { kind: 'branch', baseRef: 'main' }))).toBe(!forgotten)
    },
  )
})

describe('working-tree fallback tags', () => {
  beforeEach(() => {
    forgetLoadedDiffs()
  })

  it('keeps the fallback flags apart: an explicit base shows the working tree without the Automatic claim', () => {
    const key = keyOf('/repo', { kind: 'all', baseRef: 'main' })
    const loading = initialDiffState(key)

    const loaded = diffPanelReducer(loading, {
      type: 'load-success',
      fileDiffs: [],
      resolvedBaseRef: null,
      automaticFellBackToWorkingTree: false,
      showsWorkingTree: true,
      untrackedNotListed: 0,
      untrackedUnavailable: false,
    })

    expect(loaded.showsWorkingTree).toBe(true)
    expect(loaded.automaticFellBackToWorkingTree).toBe(false)
  })

  it('remembers the tag for a scope and clears it on failure and on a scope switch', () => {
    const key = keyOf('/repo', { kind: 'all', baseRef: 'main' })
    rememberDiffs(key, { ...diffOf(1), showsWorkingTree: true })

    const remembered = initialDiffState(key)
    expect(remembered.showsWorkingTree).toBe(true)

    const failed = diffPanelReducer(remembered, { type: 'load-failure', error: 'boom' })
    expect(failed.showsWorkingTree).toBe(false)
    expect(
      initialDiffState(keyOf('/repo', { kind: 'all', baseRef: 'develop' })).showsWorkingTree,
    ).toBe(false)
  })
})
