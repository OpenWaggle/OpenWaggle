import { WorkingPath } from '@shared/types/brand'
import type { LocalVcsStatus, RemoteVcsStatus } from '@shared/types/git'
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useCombinedVcsStatus } from '../useCombinedVcsStatus'

const getLocalVcsStatus = vi.hoisted(() => vi.fn())
const getRemoteVcsStatus = vi.hoisted(() => vi.fn())

vi.mock('@/shared/lib/ipc', () => ({
  api: { getLocalVcsStatus, getRemoteVcsStatus },
}))

const LOCAL_STATUS: LocalVcsStatus = {
  isRepo: true,
  sourceControlProvider: { id: 'github', host: 'github.com' },
  sourceControlHost: { host: 'github.com', provider: 'github', source: 'public-host' },
  sourceControlAttention: null,
  sourceControlRepositoryUrl: null,
  hasPrimaryRemote: true,
  defaultRef: 'main',
  isDefaultRef: true,
  refName: 'main',
  pushTargetRef: 'main',
  pushTargetIsDefaultRef: true,
  hasWorkingTreeChanges: true,
  workingTree: { files: [], insertions: 0, deletions: 0 },
}

const REMOTE_STATUS: RemoteVcsStatus = {
  hasUpstream: true,
  aheadCount: 0,
  behindCount: 0,
  aheadOfDefaultCount: null,
  changeRequest: null,
  changeRequestAttention: null,
  changeRequestAccount: null,
}

describe('useCombinedVcsStatus', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    getLocalVcsStatus.mockReset()
    getRemoteVcsStatus.mockReset().mockResolvedValue({ ok: true, status: REMOTE_STATUS })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('recovers automatically from a transient local status failure', async () => {
    getLocalVcsStatus
      .mockResolvedValueOnce({
        ok: false,
        code: 'unknown',
        message: 'Git was temporarily unavailable.',
      })
      .mockResolvedValueOnce({
        ok: false,
        code: 'unknown',
        message: 'Git was temporarily unavailable.',
      })
      .mockResolvedValueOnce({
        ok: false,
        code: 'unknown',
        message: 'Git was temporarily unavailable.',
      })
      .mockResolvedValueOnce({
        ok: false,
        code: 'unknown',
        message: 'Git was temporarily unavailable.',
      })
      .mockResolvedValueOnce({ ok: true, status: LOCAL_STATUS })

    const { result } = renderHook(() => useCombinedVcsStatus(WorkingPath('/project')))

    await act(async () => {
      await vi.runAllTimersAsync()
    })

    expect(getLocalVcsStatus).toHaveBeenCalledTimes(5)
    expect(getRemoteVcsStatus).toHaveBeenCalledOnce()
    expect(result.current.status).toEqual({ ...LOCAL_STATUS, ...REMOTE_STATUS })
  })

  it('does not retry when the selected folder is not a repository', async () => {
    getLocalVcsStatus.mockResolvedValue({
      ok: false,
      code: 'not-a-repo',
      message: 'Selected folder is not a Git repository.',
    })

    const { result } = renderHook(() => useCombinedVcsStatus(WorkingPath('/project')))

    await act(async () => {
      await vi.runAllTimersAsync()
    })

    expect(getLocalVcsStatus).toHaveBeenCalledOnce()
    expect(getRemoteVcsStatus).not.toHaveBeenCalled()
    expect(result.current.status).toBeNull()
    expect(result.current.localState).toBe('unavailable')
  })

  // QA round 5 (P6-14): a deleted worktree kept "Loading branch…" through every retry.
  it('settles at once on a folder that no longer exists, with the Host sentence', async () => {
    getLocalVcsStatus.mockResolvedValue({
      ok: false,
      code: 'folder-missing',
      message: "This Session's worktree folder no longer exists.",
    })

    const { result } = renderHook(() => useCombinedVcsStatus(WorkingPath('/project')))
    await act(async () => {
      await vi.runAllTimersAsync()
    })

    expect(getLocalVcsStatus).toHaveBeenCalledOnce()
    expect(result.current.localState).toBe('unavailable')
    expect(result.current.localProblem).toBe("This Session's worktree folder no longer exists.")
    expect(result.current.remoteState).toBe('unavailable')
  })

  it('stops retrying after the bounded local retry budget is exhausted', async () => {
    getLocalVcsStatus.mockResolvedValue({
      ok: false,
      code: 'unknown',
      message: 'Git is unavailable.',
    })

    const { result } = renderHook(() => useCombinedVcsStatus(WorkingPath('/project')))

    await act(async () => {
      await vi.runAllTimersAsync()
    })

    expect(getLocalVcsStatus).toHaveBeenCalledTimes(5)
    expect(getRemoteVcsStatus).not.toHaveBeenCalled()
    expect(result.current.status).toBeNull()
    expect(result.current.localState).toBe('error')
    expect(result.current.remoteState).toBe('error')
  })

  it('cancels an old path retry when the opened session changes', async () => {
    getLocalVcsStatus.mockImplementation(async (workingPath: string) =>
      workingPath === '/project-a'
        ? { ok: false, code: 'unknown', message: 'Git is unavailable.' }
        : { ok: true, status: LOCAL_STATUS },
    )
    const { result, rerender } = renderHook(
      ({ workingPath }: { readonly workingPath: string }) =>
        useCombinedVcsStatus(WorkingPath(workingPath)),
      { initialProps: { workingPath: '/project-a' } },
    )

    await act(async () => {
      await Promise.resolve()
    })
    rerender({ workingPath: '/project-b' })
    await act(async () => {
      await vi.runAllTimersAsync()
    })

    expect(getLocalVcsStatus.mock.calls.map(([workingPath]) => workingPath)).toEqual([
      '/project-a',
      '/project-b',
    ])
    expect(getRemoteVcsStatus).toHaveBeenCalledOnce()
    expect(getRemoteVcsStatus).toHaveBeenCalledWith(WorkingPath('/project-b'))
    expect(result.current.status).toEqual({ ...LOCAL_STATUS, ...REMOTE_STATUS })
  })

  it('keeps remote discovery distinct from a confirmed missing change request', async () => {
    const remote = Promise.withResolvers<{
      readonly ok: true
      readonly status: RemoteVcsStatus
    }>()
    getLocalVcsStatus.mockResolvedValue({ ok: true, status: LOCAL_STATUS })
    getRemoteVcsStatus.mockReturnValue(remote.promise)
    const { result } = renderHook(() => useCombinedVcsStatus(WorkingPath('/project')))

    await act(async () => Promise.resolve())
    expect(result.current.remoteState).toBe('loading')

    remote.resolve({ ok: true, status: REMOTE_STATUS })
    await act(async () => Promise.resolve())
    expect(result.current.remoteState).toBe('loaded')
    expect(result.current.status?.changeRequest).toBeNull()
  })

  it('reports a remote discovery failure without treating it as no change request', async () => {
    getLocalVcsStatus.mockResolvedValue({ ok: true, status: LOCAL_STATUS })
    getRemoteVcsStatus.mockResolvedValue({
      ok: false,
      code: 'remote-unreachable',
      message: 'Remote unavailable.',
    })
    const { result } = renderHook(() => useCombinedVcsStatus(WorkingPath('/project')))

    await act(async () => Promise.resolve())
    expect(result.current.remoteState).toBe('error')
    expect(result.current.remote).toBeNull()
  })

  it('revalidates the same working tree without replacing loaded status by loading states', async () => {
    const nextLocal = Promise.withResolvers<{
      readonly ok: true
      readonly status: LocalVcsStatus
    }>()
    const nextRemote = Promise.withResolvers<{
      readonly ok: true
      readonly status: RemoteVcsStatus
    }>()
    const changed = { ...LOCAL_STATUS, hasWorkingTreeChanges: false }
    getLocalVcsStatus
      .mockResolvedValueOnce({ ok: true, status: LOCAL_STATUS })
      .mockReturnValueOnce(nextLocal.promise)
    getRemoteVcsStatus
      .mockResolvedValueOnce({ ok: true, status: REMOTE_STATUS })
      .mockReturnValueOnce(nextRemote.promise)

    const { result, rerender } = renderHook(
      ({ refreshToken }: { readonly refreshToken: number }) =>
        useCombinedVcsStatus(WorkingPath('/project'), refreshToken),
      { initialProps: { refreshToken: 0 } },
    )
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(result.current.localState).toBe('loaded')
    expect(result.current.remoteState).toBe('loaded')

    rerender({ refreshToken: 1 })
    await act(async () => Promise.resolve())

    // A turn boundary refresh must not flash "Checking Git status" / "Checking PR status".
    expect(result.current.localState).toBe('loaded')
    expect(result.current.remoteState).toBe('loaded')
    expect(result.current.status).toEqual({ ...LOCAL_STATUS, ...REMOTE_STATUS })

    nextLocal.resolve({ ok: true, status: changed })
    await act(async () => Promise.resolve())
    expect(result.current.local).toEqual(changed)
    expect(result.current.remoteState).toBe('loaded')

    nextRemote.resolve({ ok: true, status: { ...REMOTE_STATUS, aheadCount: 2 } })
    await act(async () => Promise.resolve())
    expect(result.current.status?.aheadCount).toBe(2)
  })

  it('drops the previous branch remote status when the same tree checks out another branch', async () => {
    const nextRemote = Promise.withResolvers<{
      readonly ok: false
      readonly code: string
      readonly message: string
    }>()
    const feature = { ...LOCAL_STATUS, refName: 'feature/next', isDefaultRef: false }
    getLocalVcsStatus
      .mockResolvedValueOnce({ ok: true, status: LOCAL_STATUS })
      .mockResolvedValueOnce({ ok: true, status: feature })
    getRemoteVcsStatus
      .mockResolvedValueOnce({
        ok: true,
        status: { ...REMOTE_STATUS, changeRequest: { number: 7 } },
      })
      .mockReturnValueOnce(nextRemote.promise)
    const { result, rerender } = renderHook(
      ({ refreshToken }: { readonly refreshToken: number }) =>
        useCombinedVcsStatus(WorkingPath('/project'), refreshToken),
      { initialProps: { refreshToken: 0 } },
    )
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(result.current.remote?.changeRequest).toEqual({ number: 7 })

    rerender({ refreshToken: 1 })
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(result.current.local?.refName).toBe('feature/next')
    expect(result.current.remote).toBeNull()
    expect(result.current.remoteState).toBe('loading')

    nextRemote.resolve({ ok: false, code: 'remote-unreachable', message: 'offline' })
    await act(async () => Promise.resolve())
    // A failure for the new branch is reported, not papered over with the old branch's answer.
    expect(result.current.remoteState).toBe('error')
  })

  it('keeps the same status object when a revalidation returns identical data', async () => {
    getLocalVcsStatus.mockImplementation(async () => ({ ok: true, status: { ...LOCAL_STATUS } }))
    getRemoteVcsStatus.mockImplementation(async () => ({ ok: true, status: { ...REMOTE_STATUS } }))
    const { result, rerender } = renderHook(
      ({ refreshToken }: { readonly refreshToken: number }) =>
        useCombinedVcsStatus(WorkingPath('/project'), refreshToken),
      { initialProps: { refreshToken: 0 } },
    )
    await act(async () => {
      await vi.runAllTimersAsync()
    })
    const firstLocal = result.current.local
    const firstRemote = result.current.remote

    rerender({ refreshToken: 1 })
    await act(async () => {
      await vi.runAllTimersAsync()
    })

    expect(result.current.local).toBe(firstLocal)
    expect(result.current.remote).toBe(firstRemote)
  })

  it('retires an in-flight snapshot when the shared Git refresh token advances', async () => {
    const stale = Promise.withResolvers<{
      readonly ok: true
      readonly status: LocalVcsStatus
    }>()
    const fresh = { ...LOCAL_STATUS, refName: 'feature/fresh', isDefaultRef: false }
    getLocalVcsStatus
      .mockReturnValueOnce(stale.promise)
      .mockResolvedValueOnce({ ok: true, status: fresh })

    const { result, rerender } = renderHook(
      ({ refreshToken }: { readonly refreshToken: number }) =>
        useCombinedVcsStatus(WorkingPath('/project'), refreshToken),
      { initialProps: { refreshToken: 0 } },
    )

    await act(async () => {
      rerender({ refreshToken: 1 })
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(result.current.local?.refName).toBe('feature/fresh')

    stale.resolve({ ok: true, status: LOCAL_STATUS })
    await act(async () => Promise.resolve())

    expect(result.current.local?.refName).toBe('feature/fresh')
    expect(getLocalVcsStatus).toHaveBeenCalledTimes(2)
  })
})
