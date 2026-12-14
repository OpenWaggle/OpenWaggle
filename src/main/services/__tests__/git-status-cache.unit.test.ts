import { beforeEach, describe, expect, it } from 'vitest'
import {
  getCachedGitStatus,
  getGitStatusCacheToken,
  getOrLoadCachedGitStatus,
  invalidateGitStatusCache,
  setCachedGitStatus,
} from '../git-status-cache'

const TTL_MS = 60_000
const TREE_A = '/repo'
// Session worktrees live under ~/.openwaggle/worktrees/<repo>/<sessionId>, outside
// the checkout, which is what makes prefix-based alias matching safe.
const TREE_B = '/home/dev/.openwaggle/worktrees/repo/session-1'

function status(branch: string) {
  return {
    branch,
    additions: 0,
    deletions: 0,
    filesChanged: 0,
    changedFiles: [],
    clean: true,
    ahead: 0,
    behind: 0,
  }
}

function cache(workingPath: string, branch: string) {
  setCachedGitStatus(workingPath, status(branch), getGitStatusCacheToken(workingPath))
}

describe('git status cache invalidation', () => {
  beforeEach(() => {
    invalidateGitStatusCache()
  })

  /**
   * The reason invalidation is path-scoped: staging in one session's worktree used to
   * wipe the whole cache, so every other open session re-ran a full `git diff` for a
   * change that never touched it.
   */
  it('invalidates only the named working tree', () => {
    cache(TREE_A, 'main')
    cache(TREE_B, 'feature')

    invalidateGitStatusCache(TREE_B)

    expect(getCachedGitStatus(TREE_A, TTL_MS)).toMatchObject({ branch: 'main' })
    expect(getCachedGitStatus(TREE_B, TTL_MS)).toBeNull()
  })

  it('clears every tree when no path is named', () => {
    cache(TREE_A, 'main')
    cache(TREE_B, 'feature')

    invalidateGitStatusCache()

    expect(getCachedGitStatus(TREE_A, TTL_MS)).toBeNull()
    expect(getCachedGitStatus(TREE_B, TTL_MS)).toBeNull()
  })

  /**
   * Staging in a subdirectory changes the status reported for the repository root, so
   * a mutation under one alias must invalidate the other. This is what the previous
   * blanket invalidation was covering, and losing it would silently serve stale
   * status after a stage-all issued from a subdirectory.
   */
  it('invalidates a cached ancestor when a subdirectory is mutated', () => {
    cache(TREE_A, 'main')

    invalidateGitStatusCache(`${TREE_A}/src/feature`)

    expect(getCachedGitStatus(TREE_A, TTL_MS)).toBeNull()
  })

  it('leaves a sibling worktree alone', () => {
    cache(TREE_A, 'main')
    cache(TREE_B, 'feature')

    invalidateGitStatusCache(`${TREE_A}/src`)

    // TREE_B is a linked worktree living outside the checkout, so it is untouched.
    expect(getCachedGitStatus(TREE_B, TTL_MS)).toMatchObject({ branch: 'feature' })
  })

  // A response that started before an invalidation must not be written back
  // afterwards, or the cache would resurrect state the mutation just invalidated.
  it('drops a cache write whose token predates an invalidation', () => {
    const staleToken = getGitStatusCacheToken(TREE_A)
    invalidateGitStatusCache(TREE_A)

    setCachedGitStatus(TREE_A, status('stale'), staleToken)

    expect(getCachedGitStatus(TREE_A, TTL_MS)).toBeNull()
  })

  /*
   * A file saved in the Host drops the tree's status while a read that began before the save may
   * still be running (ADR 0079). That read must not be cached or joined: the window re-reads on
   * the change broadcast and must get the tree after the save.
   */
  it('drops a read that started before an invalidation and starts a fresh one', async () => {
    const before = Promise.withResolvers<ReturnType<typeof status>>()
    const staleRead = getOrLoadCachedGitStatus(TREE_A, TTL_MS, () => before.promise)

    invalidateGitStatusCache(TREE_A)
    const freshRead = getOrLoadCachedGitStatus(TREE_A, TTL_MS, async () => status('after-save'))
    before.resolve(status('before-save'))

    await expect(staleRead).resolves.toMatchObject({ branch: 'before-save' })
    await expect(freshRead).resolves.toMatchObject({ branch: 'after-save' })
    expect(getCachedGitStatus(TREE_A, TTL_MS)).toMatchObject({ branch: 'after-save' })
  })

  it('does not cache a read that finishes after an invalidation when no read follows', async () => {
    const before = Promise.withResolvers<ReturnType<typeof status>>()
    const staleRead = getOrLoadCachedGitStatus(TREE_A, TTL_MS, () => before.promise)

    invalidateGitStatusCache(TREE_A)
    before.resolve(status('before-save'))
    await staleRead

    expect(getCachedGitStatus(TREE_A, TTL_MS)).toBeNull()
  })
})
