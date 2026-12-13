import { runPromise } from 'effect/Effect'
import { describe, expect, it, vi } from 'vitest'

const { invalidatedVcsPaths, invalidatedStatusPaths } = vi.hoisted(() => {
  const vcs: (string | undefined)[] = []
  const status: (string | undefined)[] = []
  return { invalidatedVcsPaths: vcs, invalidatedStatusPaths: status }
})

vi.mock('../vcs-status-cache', () => ({
  invalidateVcsStatus: (path?: string) => invalidatedVcsPaths.push(path),
  readLocalVcsStatus: vi.fn(),
  readRemoteVcsStatus: vi.fn(),
}))
vi.mock('../../git-status-cache', () => ({
  getOrLoadCachedGitStatus: vi.fn(),
  invalidateGitStatusCache: (path?: string) => invalidatedStatusPaths.push(path),
  subscribeGitStatusInvalidation: vi.fn(),
}))
vi.mock('../branch-mutations', () => ({
  checkoutGitBranch: vi.fn(async () => ({ ok: true, message: 'Switched branch.' })),
  createGitBranch: vi.fn(async () => ({ ok: true, message: 'Created branch.' })),
  validateGitBranchName: vi.fn(),
}))

const { checkoutBranch } = await import('../git-host-operations')

/**
 * A checkout moves HEAD, so the cached VCS status describes the branch the user has left. That status carries
 * `isDefaultRef`, which the confirmation before a push to the default branch waits on - so leaving it cached
 * meant checking out the default branch and pressing Commit & push within the cache window pushed to it with no
 * confirmation at all.
 */
describe('checking out a branch', () => {
  it('invalidates the VCS status the default-branch confirmation reads', async () => {
    await runPromise(checkoutBranch('/repo', { name: 'main' }))

    expect(invalidatedVcsPaths).toContain('/repo')
    expect(invalidatedStatusPaths).toContain('/repo')
  })
})
