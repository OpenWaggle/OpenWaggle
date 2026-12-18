import { SessionId } from '@shared/types/brand'
import type { GitWorktreeMutationResult } from '@shared/types/git'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { BoundWorkspaceResource } from '../../../../store/session-details'
import { session, unrelatedWorktreeGitResult } from './session-worktree-birth-test-helpers'
import { answerExistsInEachTest } from '../../../../test-support/platform-file-system'

const {
  adoptSessionWorktreeForSetupMock,
  resetSessionWorktreeSetupMock,
  runGitMock,
  createGitWorktreeMock,
  applyWorkspaceHandoffSeedMock,
  releaseWorkspaceHandoffSeedMock,
  getBoundWorkspaceResourceMock,
  setSessionWorktreeMock,
  resolveFreshWorktreeBaseRefMock,
} = vi.hoisted(() => ({
  adoptSessionWorktreeForSetupMock: vi.fn(async () => null),
  resetSessionWorktreeSetupMock: vi.fn(),
  runGitMock: vi.fn(async (_cwd: string, _args: readonly string[]) => ({
    code: 0,
    stdout: 'main\n',
    stderr: '',
  })),
  createGitWorktreeMock: vi.fn<() => Promise<GitWorktreeMutationResult>>(async () => ({
    ok: true,
    message: 'ok',
    path: '/wt',
  })),
  applyWorkspaceHandoffSeedMock: vi.fn(async () => {}),
  releaseWorkspaceHandoffSeedMock: vi.fn(async () => {}),
  getBoundWorkspaceResourceMock: vi.fn<() => Promise<BoundWorkspaceResource | null>>(async () =>
    Promise.resolve(null),
  ),
  setSessionWorktreeMock: vi.fn(async () => {}),
  resolveFreshWorktreeBaseRefMock: vi.fn<
    (workspace: Pick<BoundWorkspaceResource, 'worktreeBaseRef'>) => Promise<string | null>
  >(
    async (workspace: Pick<BoundWorkspaceResource, 'worktreeBaseRef'>) =>
      workspace.worktreeBaseRef ?? 'main',
  ),
}))

const existsSyncMock = vi.fn((_candidate: string) => true)
answerExistsInEachTest(existsSyncMock)
vi.mock('../../../git/run-git', () => ({ runGit: runGitMock }))
vi.mock('../session-branch-freshness', () => ({
  resolveFreshWorktreeBaseRef: resolveFreshWorktreeBaseRefMock,
}))
vi.mock('../../../git/worktree', () => ({ createGitWorktree: createGitWorktreeMock }))
vi.mock('../../../../store/session-details', () => ({
  getBoundWorkspaceResource: getBoundWorkspaceResourceMock,
  validateSessionWorktreeBirthAuthority: vi.fn(async () => {}),
  adoptSessionWorktreeForSetup: adoptSessionWorktreeForSetupMock,
  resetSessionWorktreeSetup: resetSessionWorktreeSetupMock,
  setSessionWorktree: setSessionWorktreeMock,
}))
vi.mock('../session-worktree-setup-dispatch', () => ({
  dispatchPendingSessionWorktreeSetup: vi.fn(),
}))
vi.mock('../../../git/workspace-handoff-snapshot', () => ({
  applyWorkspaceHandoffSeed: applyWorkspaceHandoffSeedMock,
  releaseWorkspaceHandoffSeed: releaseWorkspaceHandoffSeedMock,
}))

const { ensureSessionWorktreeProjectPath } = await import('../session-worktree-birth')

describe('ensureSessionWorktreeProjectPath', () => {
  beforeEach(() => {
    adoptSessionWorktreeForSetupMock.mockReset().mockResolvedValue(null)
    /*
     * Default to "exists", except the deterministic birth path, which by definition does not
     * exist before the first send. Blanket `true` made the first-send tests unrealistic and
     * hid the adopt-on-repeat behaviour below.
     */
    existsSyncMock
      .mockReset()
      .mockImplementation((candidate: string) => !candidate.includes('/.openwaggle/worktrees/'))
    runGitMock.mockReset().mockResolvedValue({ code: 0, stdout: 'main\n', stderr: '' })
    createGitWorktreeMock.mockReset().mockResolvedValue({ ok: true, message: 'ok', path: '/wt' })
    applyWorkspaceHandoffSeedMock.mockReset().mockResolvedValue(undefined)
    releaseWorkspaceHandoffSeedMock.mockReset().mockResolvedValue(undefined)
    getBoundWorkspaceResourceMock.mockReset().mockResolvedValue(null)
    resetSessionWorktreeSetupMock.mockReset().mockImplementation(async (_id, worktreePath) => ({
      worktreePath,
      generation: 'generation-1',
    }))
    setSessionWorktreeMock.mockReset().mockResolvedValue(undefined)
    resolveFreshWorktreeBaseRefMock
      .mockReset()
      .mockImplementation(
        async (workspace: Pick<BoundWorkspaceResource, 'worktreeBaseRef'>) =>
          workspace.worktreeBaseRef ?? 'main',
      )
  })

  it('returns the opened checkout for local-mode sessions without creating a worktree', async () => {
    await expect(
      ensureSessionWorktreeProjectPath(session({ workspaceKind: 'local' })),
    ).resolves.toBe('/repo')
    expect(createGitWorktreeMock).not.toHaveBeenCalled()
  })

  it('reuses an existing worktree path in worktree mode', async () => {
    const result = await ensureSessionWorktreeProjectPath(
      session({ workspaceKind: 'worktree', worktreePath: '/wt/existing' }),
    )
    expect(result).toBe('/wt/existing')
  })

  it('creates and persists a worktree on first send in worktree mode', async () => {
    createGitWorktreeMock.mockResolvedValue({ ok: true, message: 'ok', path: '/ignored' })
    const result = await ensureSessionWorktreeProjectPath(session({ workspaceKind: 'worktree' }))
    expect(createGitWorktreeMock).toHaveBeenCalledWith(
      '/repo',
      expect.objectContaining({ baseRef: 'main', branch: 'ow/session-sess-abcdef12' }),
      // No handoff waits for this worktree, so its checkout downloads its LFS files as Git does.
      { withoutLfsDownloads: false, onBranch: expect.any(Function) },
    )
    expect(setSessionWorktreeMock).toHaveBeenCalledWith(
      expect.anything(),
      'worktree',
      result,
      'ow/session-sess-abcdef12',
    )
    expect(result).toContain('/.openwaggle/worktrees/repo/')
  })

  it('passes the run cancellation signal into worktree creation', async () => {
    const controller = new AbortController()

    await ensureSessionWorktreeProjectPath(session({ workspaceKind: 'worktree' }), {
      signal: controller.signal,
    })

    expect(createGitWorktreeMock).toHaveBeenCalledWith('/repo', expect.anything(), {
      signal: controller.signal,
      withoutLfsDownloads: false,
      onBranch: expect.any(Function),
    })
  })

  it('adopts the worktree on a repeat call with a stale session record instead of recreating it', async () => {
    const stale = session({ workspaceKind: 'worktree' })
    let created = false
    existsSyncMock.mockImplementation((candidate: string) => {
      if (candidate.includes('/.openwaggle/worktrees/')) return created
      return true
    })
    createGitWorktreeMock.mockImplementation(() => {
      created = true
      return Promise.resolve({ ok: true, message: 'ok', path: '/ignored' })
    })

    const first = await ensureSessionWorktreeProjectPath(stale)
    const second = await ensureSessionWorktreeProjectPath(stale)

    expect(second).toBe(first)
    expect(createGitWorktreeMock).toHaveBeenCalledTimes(1)
  })

  it('refuses to run when the recorded worktree has vanished', async () => {
    existsSyncMock.mockReturnValue(false)

    await expect(
      ensureSessionWorktreeProjectPath(
        session({ workspaceKind: 'worktree', worktreePath: '/wt/gone', worktreeBaseRef: 'main' }),
      ),
    ).rejects.toThrow(/no longer exists/)

    expect(createGitWorktreeMock).not.toHaveBeenCalled()
  })

  it('throws (no silent fallback) when worktree creation fails in worktree mode', async () => {
    createGitWorktreeMock.mockResolvedValue({ ok: false, code: 'unknown', message: 'boom' })
    await expect(
      ensureSessionWorktreeProjectPath(session({ workspaceKind: 'worktree' })),
    ).rejects.toThrow(/Could not create a worktree/)
    expect(setSessionWorktreeMock).not.toHaveBeenCalled()
  })

  it.each([
    [
      'unknown',
      'The files kept with Git LFS could not be given their content in the new worktree: ENOSPC: no space left on device. The worktree was removed again.',
      'Could not create a worktree for this session (unknown): The files kept with Git LFS could not be given their content in the new worktree: ENOSPC: no space left on device. The worktree was removed again. Fix the repository state or switch this session to Local mode.',
    ],
    // QA round 20: a file at the worktrees folder is no repository state to fix.
    [
      'worktree-path-blocked',
      '/home/me/.openwaggle/worktrees/app is a file, where the worktree needs a folder.',
      'Could not create a worktree for this session: /home/me/.openwaggle/worktrees/app is a file, where the worktree needs a folder. Move or rename that file, or switch this session to Local mode.',
    ],
  ] as const)('says why the worktree could not be created (%s)', async (code, message, said) => {
    createGitWorktreeMock.mockResolvedValue({ ok: false, code, message })
    await expect(
      ensureSessionWorktreeProjectPath(session({ workspaceKind: 'worktree' })),
    ).rejects.toThrow(said)
    expect(setSessionWorktreeMock).not.toHaveBeenCalled()
  })

  it('throws when no base branch is resolvable (detached HEAD)', async () => {
    resolveFreshWorktreeBaseRefMock.mockResolvedValue(null)
    await expect(
      ensureSessionWorktreeProjectPath(session({ workspaceKind: 'worktree' })),
    ).rejects.toThrow(/no base branch is resolvable/)
    expect(createGitWorktreeMock).not.toHaveBeenCalled()
  })

  it('keys shared worktree birth by Workspace identity rather than one member Session', async () => {
    existsSyncMock.mockReturnValue(false)
    getBoundWorkspaceResourceMock.mockResolvedValue({
      id: 'workspace-shared',
      projectPath: '/repo',
      kind: 'managed-worktree',
      workingPath: '/managed/workspace-shared',
      lifecycleState: 'pending',
      worktreeBranch: 'ow/session-workspace-shared',
      worktreeBaseRef: 'main',
      worktreeStartFromOrigin: false,
      handoffSeedRef: null,
      handoffSeedBaseRef: null,
      handoffSeedState: 'none',
    })

    const [first, second] = await Promise.all([
      ensureSessionWorktreeProjectPath(
        session({ id: SessionId('session-one'), workspaceKind: 'worktree' }),
      ),
      ensureSessionWorktreeProjectPath(
        session({ id: SessionId('session-two'), workspaceKind: 'worktree' }),
      ),
    ])

    expect(first).toBe('/managed/workspace-shared')
    expect(second).toBe(first)
    expect(createGitWorktreeMock).toHaveBeenCalledOnce()
    expect(createGitWorktreeMock).toHaveBeenCalledWith(
      '/repo',
      { path: '/managed/workspace-shared', branch: 'ow/session-workspace-shared', baseRef: 'main' },
      { withoutLfsDownloads: false, onBranch: expect.any(Function) },
    )
  })

  it('applies a durable handoff seed before publishing the Workspace as ready', async () => {
    existsSyncMock.mockReturnValue(false)
    getBoundWorkspaceResourceMock.mockResolvedValue({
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
    })

    await ensureSessionWorktreeProjectPath(session({ workspaceKind: 'worktree' }))

    // The handoff's target holds what its source holds: its checkout downloads no LFS file.
    expect(createGitWorktreeMock).toHaveBeenCalledWith('/repo', expect.anything(), {
      withoutLfsDownloads: true,
      onBranch: expect.any(Function),
    })
    expect(applyWorkspaceHandoffSeedMock).toHaveBeenCalledWith({
      projectPath: '/repo',
      workingPath: '/managed/workspace-seeded',
      sourceHead: 'head-sha',
      snapshotRef: 'refs/openwaggle/workspace-handoffs/workspace-seeded',
    })
    expect(applyWorkspaceHandoffSeedMock.mock.invocationCallOrder[0]).toBeLessThan(
      setSessionWorktreeMock.mock.invocationCallOrder[0] ?? Number.POSITIVE_INFINITY,
    )
    expect(releaseWorkspaceHandoffSeedMock).toHaveBeenCalledOnce()
  })

  it('retries a cancelled in-flight birth for a replacement send with a live signal', async () => {
    existsSyncMock.mockReturnValue(false)
    const cancelledController = new AbortController()
    const replacementController = new AbortController()
    const cancelledBirth: { reject: (reason?: unknown) => void } = {
      reject: () => undefined,
    }
    createGitWorktreeMock
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            cancelledBirth.reject = reject
          }),
      )
      .mockResolvedValueOnce({ ok: true, message: 'ok', path: '/wt' })

    const cancelled = ensureSessionWorktreeProjectPath(session({ workspaceKind: 'worktree' }), {
      signal: cancelledController.signal,
    })
    await vi.waitFor(() => expect(createGitWorktreeMock).toHaveBeenCalledTimes(1))

    cancelledController.abort()
    const replacement = ensureSessionWorktreeProjectPath(session({ workspaceKind: 'worktree' }), {
      signal: replacementController.signal,
    })
    cancelledBirth.reject(cancelledController.signal.reason)

    await expect(cancelled).rejects.toMatchObject({ name: 'AbortError' })
    await expect(replacement).resolves.toContain('/.openwaggle/worktrees/repo/')
    expect(createGitWorktreeMock).toHaveBeenCalledTimes(2)
  })

  it('does not adopt a directory that is not a worktree of this repository', async () => {
    existsSyncMock.mockReset().mockReturnValue(true)
    runGitMock.mockReset().mockImplementation(unrelatedWorktreeGitResult)
    await expect(
      ensureSessionWorktreeProjectPath(session({ workspaceKind: 'worktree' })),
    ).rejects.toThrow(/already exists and is not a worktree/)

    expect(createGitWorktreeMock).not.toHaveBeenCalled()
  })

  it('treats a recorded path that is no longer a worktree as missing, rather than using it', async () => {
    existsSyncMock.mockReset().mockReturnValue(true)
    runGitMock.mockReset().mockImplementation(unrelatedWorktreeGitResult)

    await expect(
      ensureSessionWorktreeProjectPath(
        session({ workspaceKind: 'worktree', worktreePath: '/stale/tree' }),
      ),
    ).rejects.toThrow(/no longer exists|not a worktree/)
  })
})
