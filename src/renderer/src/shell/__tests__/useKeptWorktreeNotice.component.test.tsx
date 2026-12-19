import { SessionId } from '@shared/types/brand'
import type { KeptWorktree, KeptWorktreeClaim } from '@shared/types/chat-folder'
import type { SessionHostEventEnvelope } from '@shared/types/session-host-event'
import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { keptWorktreesNotice } from '@/features/sessions/lib'
import { useUIStore } from '@/shell/ui-store'
import { useKeptWorktreeNotice } from '../useKeptWorktreeNotice'

const { acknowledge, claim, onSessionHostEvent, onSessionHostResyncRequired, revealPath } =
  vi.hoisted(() => ({
    acknowledge: vi.fn(async (_claimId: string) => true),
    claim: vi.fn<() => Promise<KeptWorktreeClaim>>(),
    onSessionHostEvent:
      vi.fn<(callback: (event: SessionHostEventEnvelope) => void) => () => void>(),
    onSessionHostResyncRequired: vi.fn<(callback: () => void) => () => void>(),
    revealPath: vi.fn(async (_path: string) => undefined),
  }))
vi.mock('@/shared/lib/ipc', () => ({
  api: {
    claimKeptWorktreeNotices: claim,
    acknowledgeKeptWorktreeNotices: acknowledge,
    onSessionHostEvent,
    onSessionHostResyncRequired,
    revealPath,
  },
}))

const KEPT: KeptWorktree = {
  sessionId: SessionId('session-1'),
  path: '/Users/me/.openwaggle/worktrees/project/workspace-1',
}

const NOTHING: KeptWorktreeClaim = { claimId: null, kept: [] }

function claimed(kept: readonly KeptWorktree[]) {
  return { claimId: 'claim-1', kept } satisfies KeptWorktreeClaim
}

function keptEvent(sequence: number) {
  return {
    cursor: { hostInstanceId: 'host', sequence },
    timestamp: 1,
    payload: {
      kind: 'session-deletion-kept-worktree',
      deletedSessionId: String(KEPT.sessionId),
      worktreePath: KEPT.path,
    },
  } satisfies SessionHostEventEnvelope
}

beforeEach(() => {
  acknowledge.mockClear()
  claim.mockReset()
  onSessionHostEvent.mockReset().mockReturnValue(vi.fn())
  onSessionHostResyncRequired.mockReset().mockReturnValue(vi.fn())
  revealPath.mockClear()
  useUIStore.getState().clearToast()
})

/*
 * #634: startup recovery finishes a deletion whose project folder is gone before the Host listens,
 * so no window is subscribed then. The window that opens afterwards claims what it kept.
 */
it('names the worktree that startup recovery kept, in a window that opens after it ran', async () => {
  claim.mockResolvedValueOnce(claimed([KEPT]))

  renderHook(() => useKeptWorktreeNotice())

  await waitFor(() =>
    expect(useUIStore.getState().toastData).toMatchObject({
      message:
        'The worktree at /Users/me/.openwaggle/worktrees/project/workspace-1 was kept because its project folder no longer exists. Delete it yourself once you have checked it.',
      variant: 'error',
      persistent: true,
    }),
  )
  act(() => useUIStore.getState().toastData?.action?.onClick?.())
  expect(revealPath).toHaveBeenCalledWith(KEPT.path)
  // Only once the toast shows does the Host stop holding it: a reload before then loses nothing.
  await waitFor(() => expect(acknowledge).toHaveBeenCalledWith('claim-1'))
})

it('stays quiet when nothing was kept, or another window claimed it', async () => {
  claim.mockResolvedValue(NOTHING)

  renderHook(() => useKeptWorktreeNotice())
  const receive = onSessionHostEvent.mock.calls[0]?.[0]
  if (!receive) throw new Error('Host subscription missing')
  act(() => receive(keptEvent(1)))

  await waitFor(() => expect(claim).toHaveBeenCalledTimes(2))
  expect(useUIStore.getState().toastData).toBeNull()
  expect(acknowledge).not.toHaveBeenCalled()
})

it('claims and names a worktree kept while the window is open', async () => {
  claim.mockResolvedValueOnce(NOTHING).mockResolvedValueOnce(claimed([KEPT]))

  renderHook(() => useKeptWorktreeNotice())
  await waitFor(() => expect(claim).toHaveBeenCalledTimes(1))
  const receive = onSessionHostEvent.mock.calls[0]?.[0]
  if (!receive) throw new Error('Host subscription missing')
  act(() => receive(keptEvent(1)))

  await waitFor(() =>
    expect(useUIStore.getState().toastData?.message).toBe(keptWorktreesNotice([KEPT])),
  )
})

// A Host that started again while the window stayed open recovered with no window subscribed.
it('claims again when the window resyncs with the Host', async () => {
  claim.mockResolvedValueOnce(NOTHING).mockResolvedValueOnce(claimed([KEPT]))

  renderHook(() => useKeptWorktreeNotice())
  await waitFor(() => expect(claim).toHaveBeenCalledTimes(1))
  const resynced = onSessionHostResyncRequired.mock.calls[0]?.[0]
  if (!resynced) throw new Error('Resync subscription missing')
  act(() => resynced())

  await waitFor(() =>
    expect(useUIStore.getState().toastData?.message).toBe(keptWorktreesNotice([KEPT])),
  )
})

it('says how many worktrees were kept when there are several', () => {
  expect(keptWorktreesNotice([KEPT, { ...KEPT, path: '/elsewhere' }])).toBe(
    '2 worktrees were kept because their project folders no longer exist, such as /Users/me/.openwaggle/worktrees/project/workspace-1. Delete them yourself once you have checked them.',
  )
  expect(keptWorktreesNotice([])).toBeNull()
})
