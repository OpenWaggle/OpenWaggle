import type { Message } from '@shared/types/agent'
import { MessageId } from '@shared/types/brand'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { BoundWorkspaceResource } from '../../../../store/session-details'
import { session } from './session-worktree-birth-test-helpers'
import { answerExistsInEachTest } from '../../../../test-support/platform-file-system'

const mocks = vi.hoisted(() => ({
  existsSync: vi.fn((candidate: string) => !candidate.includes('/.openwaggle/worktrees/')),
  runGit: vi.fn(async (_cwd: string, _args: readonly string[]) => ({
    code: 0,
    stdout: 'main\n',
    stderr: '',
  })),
  createGitWorktree: vi.fn(async () => ({ ok: true, message: 'ok', path: '/wt' })),
  resolveFreshWorktreeBaseRef: vi.fn<
    (
      workspace: Pick<BoundWorkspaceResource, 'worktreeBaseRef'>,
      _projectPath: string,
      options?: { readonly onFetch?: (base: string) => void },
    ) => Promise<string | null>
  >(
    async (
      workspace: Pick<BoundWorkspaceResource, 'worktreeBaseRef'>,
      _projectPath: string,
      options?: { readonly onFetch?: (base: string) => void },
    ) => {
      const base = workspace.worktreeBaseRef ?? 'main'
      options?.onFetch?.(`origin/${base}`)
      return base
    },
  ),
}))

// Whether a folder is there, as the code asks the platform FileSystem.
answerExistsInEachTest(mocks.existsSync)
vi.mock('../../../git/run-git', () => ({ runGit: mocks.runGit }))
vi.mock('../session-branch-freshness', () => ({
  resolveFreshWorktreeBaseRef: mocks.resolveFreshWorktreeBaseRef,
}))
vi.mock('../../../git/worktree', () => ({ createGitWorktree: mocks.createGitWorktree }))
vi.mock('../../../../store/session-details', () => ({
  getBoundWorkspaceResource: vi.fn(async () => null),
  validateSessionWorktreeBirthAuthority: vi.fn(async () => {}),
  adoptSessionWorktreeForSetup: vi.fn(async () => null),
  resetSessionWorktreeSetup: vi.fn(async (_id: unknown, worktreePath: string) => ({
    worktreePath,
    generation: 'generation-1',
  })),
  setSessionWorktree: vi.fn(async () => {}),
}))
vi.mock('../session-worktree-setup-dispatch', () => ({
  dispatchPendingSessionWorktreeSetup: vi.fn(),
}))
vi.mock('../../../git/workspace-handoff-snapshot', () => ({
  applyWorkspaceHandoffSeed: vi.fn(async () => {}),
  releaseWorkspaceHandoffSeed: vi.fn(async () => {}),
}))

const { ensureSessionWorktreeProjectPath } = await import('../session-worktree-birth')

describe('worktree birth progress', () => {
  beforeEach(() => {
    mocks.createGitWorktree.mockClear()
  })

  it('reports each first-send Git step with its label, branch, and base ref', async () => {
    const onProgress = vi.fn()

    const result = await ensureSessionWorktreeProjectPath(
      session({ workspaceKind: 'worktree', worktreeBaseRef: 'develop' }),
      { onProgress },
    )

    const branchDetails = {
      branch: 'ow/session-sess-abcdef12',
      baseRef: 'develop',
      worktreePath: result,
    }
    expect(onProgress.mock.calls.map(([progress]) => progress)).toEqual([
      {
        stage: 'preparing-workspace',
        label: 'Preparing the session worktree',
        details: ['Preparing the session worktree'],
      },
      {
        stage: 'fetching-base',
        label: 'Pulling latest origin/develop',
        details: ['Fetching origin/develop'],
      },
      {
        stage: 'checking-out-files',
        label: 'Creating worktree ow/session-sess-abcdef12 from develop',
        details: ['Creating ow/session-sess-abcdef12 from develop'],
        ...branchDetails,
      },
      {
        stage: 'worktree-created',
        details: ['Created ow/session-sess-abcdef12 from develop'],
        ...branchDetails,
      },
    ])
  })

  it('reports a recorded worktree on a retried first run, so its creation is recorded', async () => {
    const onProgress = vi.fn()
    await ensureSessionWorktreeProjectPath(
      session({ workspaceKind: 'worktree', worktreePath: '/wt/existing' }),
      { onProgress },
    )
    expect(onProgress.mock.calls.map(([progress]) => progress.stage)).toEqual([
      'preparing-workspace',
      'worktree-created',
    ])
  })

  it('reports nothing for a later turn that reuses its recorded worktree', async () => {
    const onProgress = vi.fn()
    await ensureSessionWorktreeProjectPath(
      {
        ...session({ workspaceKind: 'worktree', worktreePath: '/wt/existing' }),
        messages: [fromPartial<Message>({ id: MessageId('m-1') })],
      },
      { onProgress },
    )
    // A launch card on every turn flashed the transcript and the sidebar status.
    expect(onProgress).not.toHaveBeenCalled()
    expect(mocks.createGitWorktree).not.toHaveBeenCalled()
  })
})
