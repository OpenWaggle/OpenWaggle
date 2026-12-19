import { SessionId } from '@shared/types/brand'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  acknowledgeKeptWorktreeNotices,
  claimKeptWorktreeNotices,
  holdKeptWorktreeNotice,
} from '../kept-worktree-notices'

const { publishSessionHostEvent } = vi.hoisted(() => ({ publishSessionHostEvent: vi.fn() }))
vi.mock('../session-host-events', () => ({ publishSessionHostEvent }))

const KEPT = { sessionId: SessionId('session-1'), path: '/worktrees/session-1' }

beforeEach(() => {
  vi.useFakeTimers()
  publishSessionHostEvent.mockClear()
})

afterEach(() => {
  acknowledgeKeptWorktreeNotices(claimKeptWorktreeNotices().claimId ?? '')
  vi.useRealTimers()
})

it('holds a kept worktree until the window that claimed it says it named it', () => {
  holdKeptWorktreeNotice(KEPT)
  expect(publishSessionHostEvent).toHaveBeenCalledWith({
    kind: 'session-deletion-kept-worktree',
    deletedSessionId: KEPT.sessionId,
    worktreePath: KEPT.path,
  })

  const claim = claimKeptWorktreeNotices()
  expect(claim.kept).toEqual([KEPT])
  // Another window gets nothing while the first holds the claim.
  expect(claimKeptWorktreeNotices()).toEqual({ claimId: null, kept: [] })

  expect(acknowledgeKeptWorktreeNotices(claim.claimId ?? '')).toBe(true)
  vi.advanceTimersByTime(60_000)
  expect(claimKeptWorktreeNotices()).toEqual({ claimId: null, kept: [] })
})

// The window reloaded or closed between the claim and the toast: the worktree is not lost.
it('hands a claim no window acknowledged back to the windows after its lease', () => {
  holdKeptWorktreeNotice(KEPT)
  const claim = claimKeptWorktreeNotices()
  publishSessionHostEvent.mockClear()

  vi.advanceTimersByTime(30_000)

  expect(publishSessionHostEvent).toHaveBeenCalledOnce()
  expect(acknowledgeKeptWorktreeNotices(claim.claimId ?? '')).toBe(false)
  const again = claimKeptWorktreeNotices()
  expect(again.kept).toEqual([KEPT])
  expect(again.claimId).not.toBe(claim.claimId)
})
