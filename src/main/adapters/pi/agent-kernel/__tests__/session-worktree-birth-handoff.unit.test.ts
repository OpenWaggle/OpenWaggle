import type { GitWorktreeMutationResult } from '@shared/types/git'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { BoundWorkspaceResource } from '../../../../store/session-details'
import { session } from './session-worktree-birth-test-helpers'
import { answerExistsInEachTest } from '../../../../test-support/platform-file-system'

const mocks = vi.hoisted(() => ({
  createGitWorktree:
    vi.fn<
      (
        projectPath: string,
        payload: object,
        options: { readonly onBranch?: (created: boolean) => void },
      ) => Promise<GitWorktreeMutationResult>
    >(),
  getBoundWorkspaceResource: vi.fn<() => Promise<BoundWorkspaceResource | null>>(),
  setSessionWorktree: vi.fn(async () => {}),
  applyHandoffToNewWorktree: vi.fn(async (_born: object) => {}),
  releaseWorkspaceHandoffSeed: vi.fn(async () => {}),
}))

// The folder the worktree is born in is not there yet.
// Whether a folder is there, as the code asks the platform FileSystem.
answerExistsInEachTest(() => false)
vi.mock('../../../git/run-git', () => ({
  runGit: async () => ({ code: 0, stdout: 'main\n', stderr: '' }),
}))
vi.mock('../session-branch-freshness', () => ({
  resolveFreshWorktreeBaseRef: async () => 'head-sha',
}))
vi.mock('../../../git/worktree', () => ({ createGitWorktree: mocks.createGitWorktree }))
vi.mock('../../../../store/session-details', () => ({
  getBoundWorkspaceResource: mocks.getBoundWorkspaceResource,
  validateSessionWorktreeBirthAuthority: vi.fn(async () => {}),
  adoptSessionWorktreeForSetup: vi.fn(async () => null),
  resetSessionWorktreeSetup: vi.fn(async (_id: string, worktreePath: string) => ({
    worktreePath,
    generation: 'generation-1',
  })),
  setSessionWorktree: mocks.setSessionWorktree,
}))
vi.mock('../session-worktree-setup-dispatch', () => ({
  dispatchPendingSessionWorktreeSetup: vi.fn(),
}))
vi.mock('../../../git/workspace-handoff-snapshot', () => ({
  applyWorkspaceHandoffSeed: vi.fn(async () => {}),
  releaseWorkspaceHandoffSeed: mocks.releaseWorkspaceHandoffSeed,
}))
vi.mock('../../../git/worktree-handoff-birth', () => ({
  applyHandoffToNewWorktree: mocks.applyHandoffToNewWorktree,
}))

const { ensureSessionWorktreeProjectPath } = await import('../session-worktree-birth')

const seeded = {
  id: 'workspace-seeded',
  projectPath: '/repo',
  kind: 'managed-worktree',
  workingPath: '/managed/workspace-seeded',
  lifecycleState: 'pending',
  worktreeBranch: 'ow/session-workspace-seeded',
  worktreeBaseRef: 'head-sha',
  worktreeStartFromOrigin: false,
  handoffSeedRef: 'refs/openwaggle/workspace-handoffs/workspace-seeded',
  handoffSeedBaseRef: 'head-sha',
  handoffSeedState: 'pending',
} satisfies BoundWorkspaceResource

/** What the birth hands the apply for the worktree it has just made. */
const born = {
  projectPath: '/repo',
  worktreePath: '/managed/workspace-seeded',
  branch: 'ow/session-workspace-seeded',
  createdBranch: true,
  sourceHead: 'head-sha',
  snapshotRef: 'refs/openwaggle/workspace-handoffs/workspace-seeded',
}

describe('the birth of a worktree a handoff waits for', () => {
  beforeEach(() => {
    mocks.createGitWorktree.mockReset().mockImplementation(async (_project, _payload, options) => {
      options.onBranch?.(true)
      return { ok: true, message: 'ok', path: '/wt' }
    })
    mocks.getBoundWorkspaceResource.mockReset().mockResolvedValue(seeded)
    mocks.setSessionWorktree.mockReset().mockResolvedValue(undefined)
    mocks.applyHandoffToNewWorktree.mockReset().mockResolvedValue(undefined)
    mocks.releaseWorkspaceHandoffSeed.mockReset().mockResolvedValue(undefined)
  })

  it('hands the apply the worktree it made, with the branch it made for it', async () => {
    await ensureSessionWorktreeProjectPath(session({ workspaceKind: 'worktree' }))

    expect(mocks.applyHandoffToNewWorktree).toHaveBeenCalledWith(born)
    expect(mocks.applyHandoffToNewWorktree.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.setSessionWorktree.mock.invocationCallOrder[0] ?? Number.POSITIVE_INFINITY,
    )
  })

  // The add says, under the mutation lock, whether it made the branch or checked out one there.
  it('says that a branch was there when the add checked it out', async () => {
    mocks.createGitWorktree.mockImplementation(async (_project, _payload, options) => {
      options.onBranch?.(false)
      return { ok: true, message: 'ok', path: '/wt' }
    })

    await ensureSessionWorktreeProjectPath(session({ workspaceKind: 'worktree' }))

    expect(mocks.applyHandoffToNewWorktree).toHaveBeenCalledWith({ ...born, createdBranch: false })
  })

  it('does not publish a Workspace whose handoff was refused, and keeps its seed', async () => {
    mocks.applyHandoffToNewWorktree.mockRejectedValue(
      new Error('Refused. The new worktree was removed again.'),
    )

    await expect(
      ensureSessionWorktreeProjectPath(session({ workspaceKind: 'worktree' })),
    ).rejects.toThrow('Refused. The new worktree was removed again.')

    expect(mocks.setSessionWorktree).not.toHaveBeenCalled()
    expect(mocks.releaseWorkspaceHandoffSeed).not.toHaveBeenCalled()
  })

  it('applies no handoff, and downloads LFS files, for a birth with no handoff waiting', async () => {
    mocks.getBoundWorkspaceResource.mockResolvedValue({
      ...seeded,
      handoffSeedRef: null,
      handoffSeedBaseRef: null,
      handoffSeedState: 'none',
    })

    await ensureSessionWorktreeProjectPath(session({ workspaceKind: 'worktree' }))

    expect(mocks.createGitWorktree).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(Object),
      expect.objectContaining({ withoutLfsDownloads: false }),
    )
    expect(mocks.applyHandoffToNewWorktree).not.toHaveBeenCalled()
    expect(mocks.setSessionWorktree).toHaveBeenCalledOnce()
  })
})
