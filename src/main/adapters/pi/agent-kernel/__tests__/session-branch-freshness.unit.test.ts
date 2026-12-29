import type { Message } from '@shared/types/agent'
import { MessageId, SessionId, SupportedModelId } from '@shared/types/brand'
import type { WorkspaceKind } from '@shared/types/git'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentKernelRunInput } from '../../../../ports/agent-kernel-service'
import type { WorktreeBaseRemote } from '../../../git/remote-sync'

const {
  fetchWorktreeBaseRefMock,
  isLocalBranchMock,
  localBranchIsBehindRemoteMock,
  pullCurrentBranchFastForwardMock,
  resolveTrackedBranchMock,
  resolveWorktreeBaseRemoteMock,
  runGitMock,
} = vi.hoisted(() => ({
  resolveTrackedBranchMock: vi.fn<
    (_projectPath: string) => Promise<{ branch: string; upstream: string } | null>
  >(async (_projectPath: string) => ({
    branch: 'main',
    upstream: 'origin/main',
  })),
  resolveWorktreeBaseRemoteMock: vi.fn<
    (_projectPath: string, _refName: string) => Promise<WorktreeBaseRemote | null>
  >(async (_projectPath: string, refName: string) => ({
    remoteName: 'origin',
    branchName: refName,
  })),
  fetchWorktreeBaseRefMock: vi.fn<
    (
      _projectPath: string,
      _target: WorktreeBaseRemote,
      _options?: { readonly signal?: AbortSignal },
    ) => Promise<string | null>
  >(
    async (_projectPath: string, target: WorktreeBaseRemote) =>
      `${target.remoteName}/${target.branchName}`,
  ),
  isLocalBranchMock: vi.fn(async (_projectPath: string, _branch: string) => true),
  localBranchIsBehindRemoteMock: vi.fn(
    async (_projectPath: string, _branch: string, _remoteRef?: string) => false,
  ),
  pullCurrentBranchFastForwardMock: vi.fn(
    async (_path: string, _options?: { readonly signal?: AbortSignal }) => ({
      ok: true,
      message: 'Pulled latest changes.',
    }),
  ),
  runGitMock: vi.fn(async (_cwd: string, _args: readonly string[]) => ({
    code: 0,
    stdout: 'main\n',
    stderr: '',
  })),
}))

vi.mock('../../../git/run-git', () => ({ runGit: runGitMock }))
vi.mock('../../../git/remote-sync', () => ({
  fetchWorktreeBaseRef: fetchWorktreeBaseRefMock,
  isLocalBranch: isLocalBranchMock,
  localBranchIsBehindRemote: localBranchIsBehindRemoteMock,
  pullCurrentBranchFastForward: pullCurrentBranchFastForwardMock,
  resolveTrackedBranch: resolveTrackedBranchMock,
  resolveWorktreeBaseRemote: resolveWorktreeBaseRemoteMock,
}))

const { refreshFirstRunBranch, resolveFreshWorktreeBaseRef } =
  await import('../session-branch-freshness')

describe('resolveFreshWorktreeBaseRef', () => {
  beforeEach(() => {
    resolveWorktreeBaseRemoteMock
      .mockReset()
      .mockImplementation(async (_projectPath: string, refName: string) => ({
        remoteName: 'origin',
        branchName: refName,
      }))
    fetchWorktreeBaseRefMock
      .mockReset()
      .mockImplementation(
        async (_projectPath: string, target: WorktreeBaseRemote) =>
          `${target.remoteName}/${target.branchName}`,
      )
    isLocalBranchMock.mockReset().mockResolvedValue(true)
    localBranchIsBehindRemoteMock.mockReset().mockResolvedValue(false)
    runGitMock.mockReset().mockResolvedValue({ code: 0, stdout: 'main\n', stderr: '' })
  })

  it('skips network fetches completely when worktreeStartFromOrigin is explicitly false', async () => {
    const onFetch = vi.fn()
    await expect(
      resolveFreshWorktreeBaseRef(
        { worktreeBaseRef: 'main', worktreeStartFromOrigin: false },
        '/repo',
        { onFetch },
      ),
    ).resolves.toBe('main')
    expect(resolveWorktreeBaseRemoteMock).not.toHaveBeenCalled()
    expect(fetchWorktreeBaseRefMock).not.toHaveBeenCalled()
    expect(onFetch).not.toHaveBeenCalled()
  })

  it('fetches the resolved upstream remote and births from it when start-from-origin is true', async () => {
    const target = { remoteName: 'upstream', branchName: 'release-main' }
    resolveWorktreeBaseRemoteMock.mockResolvedValue(target)
    const onFetch = vi.fn()
    await expect(
      resolveFreshWorktreeBaseRef(
        { worktreeBaseRef: 'main', worktreeStartFromOrigin: true },
        '/repo',
        { onFetch },
      ),
    ).resolves.toBe('upstream/release-main')
    expect(onFetch).toHaveBeenCalledWith('upstream/release-main')
    expect(fetchWorktreeBaseRefMock).toHaveBeenCalledWith('/repo', target, expect.anything())
  })

  it('falls back to the local base ref when start-from-origin fetch fails or remote is missing', async () => {
    fetchWorktreeBaseRefMock.mockResolvedValue(null)
    await expect(
      resolveFreshWorktreeBaseRef(
        { worktreeBaseRef: 'main', worktreeStartFromOrigin: true },
        '/repo',
      ),
    ).resolves.toBe('main')
  })

  it('fetches the chosen branch and births from remote when unspecified and local is behind', async () => {
    localBranchIsBehindRemoteMock.mockResolvedValue(true)
    await expect(resolveFreshWorktreeBaseRef({ worktreeBaseRef: 'main' }, '/repo')).resolves.toBe(
      'origin/main',
    )
    expect(fetchWorktreeBaseRefMock).toHaveBeenCalledWith(
      '/repo',
      { remoteName: 'origin', branchName: 'main' },
      expect.anything(),
    )
  })

  it('announces the fetch before waiting on the network', async () => {
    const onFetch = vi.fn()
    fetchWorktreeBaseRefMock.mockImplementation(async () => {
      expect(onFetch).toHaveBeenCalledWith('origin/main')
      return 'origin/main'
    })
    await resolveFreshWorktreeBaseRef(
      { worktreeBaseRef: 'main', worktreeStartFromOrigin: true },
      '/repo',
      { onFetch },
    )
    expect(fetchWorktreeBaseRefMock).toHaveBeenCalledOnce()
  })

  it('keeps the local base ref when unspecified and local is not behind its remote', async () => {
    await expect(resolveFreshWorktreeBaseRef({ worktreeBaseRef: 'main' }, '/repo')).resolves.toBe(
      'main',
    )
  })

  it('falls back to the current branch when no base ref is chosen', async () => {
    await expect(resolveFreshWorktreeBaseRef({ worktreeBaseRef: null }, '/repo')).resolves.toBe(
      'main',
    )
    expect(fetchWorktreeBaseRefMock).toHaveBeenCalledWith(
      '/repo',
      { remoteName: 'origin', branchName: 'main' },
      expect.anything(),
    )
  })

  it('fetches slash-named local branches too and births from origin when behind', async () => {
    localBranchIsBehindRemoteMock.mockResolvedValue(true)
    await expect(
      resolveFreshWorktreeBaseRef({ worktreeBaseRef: 'feature/foo' }, '/repo'),
    ).resolves.toBe('origin/feature/foo')
  })

  it('does not fetch a base ref that already names a remote when unspecified', async () => {
    isLocalBranchMock.mockResolvedValue(false)
    await expect(
      resolveFreshWorktreeBaseRef({ worktreeBaseRef: 'origin/feature' }, '/repo'),
    ).resolves.toBe('origin/feature')
    expect(fetchWorktreeBaseRefMock).not.toHaveBeenCalled()
  })

  it('returns null when no branch is resolvable', async () => {
    runGitMock.mockResolvedValue({ code: 1, stdout: '', stderr: 'not a branch' })
    await expect(
      resolveFreshWorktreeBaseRef({ worktreeBaseRef: null }, '/repo'),
    ).resolves.toBeNull()
    expect(fetchWorktreeBaseRefMock).not.toHaveBeenCalled()
  })
})

describe('refreshFirstRunBranch', () => {
  function kernelInput(extra: {
    readonly workspaceKind?: WorkspaceKind
    readonly messages?: Message[]
  }) {
    return fromPartial<AgentKernelRunInput>({
      session: {
        id: SessionId('session-1'),
        projectPath: '/repo',
        messages: extra.messages ?? [],
        ...(extra.workspaceKind ? { workspaceKind: extra.workspaceKind } : {}),
      },
      runId: 'run-1',
      payload: { text: 'Do the work', attachments: [] },
      model: SupportedModelId('openai/gpt-5.4'),
      signal: new AbortController().signal,
      onEvent: vi.fn(),
    })
  }

  beforeEach(() => {
    pullCurrentBranchFastForwardMock.mockReset().mockResolvedValue({
      ok: true,
      message: 'Pulled latest changes.',
    })
    resolveTrackedBranchMock
      .mockReset()
      .mockResolvedValue({ branch: 'main', upstream: 'origin/main' })
  })

  it('reports the pull as a local launch step before it reaches the network', async () => {
    const onProgress = vi.fn()
    pullCurrentBranchFastForwardMock.mockImplementation(async () => {
      expect(onProgress).toHaveBeenCalledWith({
        stage: 'syncing-branch',
        environment: 'local',
        parallel: true,
        label: 'Pulling latest changes for main',
        details: ['Pulling origin/main into main'],
      })
      return { ok: true, message: 'Pulled latest changes.' }
    })
    await Effect.runPromise(refreshFirstRunBranch(kernelInput({}), '/repo', onProgress))
    expect(pullCurrentBranchFastForwardMock).toHaveBeenCalledOnce()
    expect(onProgress).toHaveBeenLastCalledWith({
      stage: 'syncing-branch',
      environment: 'local',
      completesStep: true,
      details: [],
    })
  })

  it('stops the pull when the run is cancelled, and does not report it finished', async () => {
    const controller = new AbortController()
    const onProgress = vi.fn()
    pullCurrentBranchFastForwardMock.mockImplementation(
      async (_path: string, options?: { readonly signal?: AbortSignal }) => {
        controller.abort()
        expect(options?.signal?.aborted).toBe(true)
        return { ok: false, message: 'aborted' }
      },
    )
    const input = fromPartial<AgentKernelRunInput>({
      ...kernelInput({}),
      signal: controller.signal,
    })
    await Effect.runPromise(refreshFirstRunBranch(input, '/repo', onProgress))
    expect(onProgress).toHaveBeenCalledTimes(1)
    expect(onProgress).not.toHaveBeenCalledWith(expect.objectContaining({ completesStep: true }))
  })

  it('skips the pull, and reports nothing, when the branch tracks no upstream', async () => {
    resolveTrackedBranchMock.mockResolvedValue(null)
    const onProgress = vi.fn()
    await Effect.runPromise(refreshFirstRunBranch(kernelInput({}), '/repo', onProgress))
    expect(pullCurrentBranchFastForwardMock).not.toHaveBeenCalled()
    expect(onProgress).not.toHaveBeenCalled()
  })

  it('pulls the checked-out branch before the first run of a local-mode conversation', async () => {
    const input = kernelInput({})
    await Effect.runPromise(refreshFirstRunBranch(input, '/repo'))
    expect(pullCurrentBranchFastForwardMock).toHaveBeenCalledWith(
      '/repo',
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    )
  })

  it('skips worktree-mode sessions', async () => {
    await Effect.runPromise(
      refreshFirstRunBranch(kernelInput({ workspaceKind: 'worktree' }), '/repo'),
    )
    expect(pullCurrentBranchFastForwardMock).not.toHaveBeenCalled()
  })

  it('never pulls from a Chat, whose folder may sit inside a repository at home (ADR 0076)', async () => {
    const chat = fromPartial<AgentKernelRunInput>({
      ...kernelInput({}),
      session: {
        id: SessionId('chat-1'),
        projectPath: null,
        chatFolderPath: '/home/.openwaggle/chats/2026-11-12-chat-chat0001',
        messages: [],
      },
    })
    await Effect.runPromise(refreshFirstRunBranch(chat, '/home/.openwaggle/chats/x'))
    expect(resolveTrackedBranchMock).not.toHaveBeenCalled()
    expect(pullCurrentBranchFastForwardMock).not.toHaveBeenCalled()
  })

  it('skips runs after the first', async () => {
    await Effect.runPromise(
      refreshFirstRunBranch(
        kernelInput({ messages: [fromPartial<Message>({ id: MessageId('m1') })] }),
        '/repo',
      ),
    )
    expect(pullCurrentBranchFastForwardMock).not.toHaveBeenCalled()
  })

  it('never blocks the turn on a failed pull', async () => {
    pullCurrentBranchFastForwardMock.mockResolvedValue({ ok: false, message: 'diverged' })
    await expect(
      Effect.runPromise(refreshFirstRunBranch(kernelInput({}), '/repo')),
    ).resolves.toBeUndefined()
  })
})
