import { SessionId } from '@shared/types/brand'
import type { SessionDraftHandover } from '@shared/types/session-pop-out'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { USER_REMOVAL_EVENT_GRACE_MS, USER_REMOVAL_MARK_MS } from '../session-pop-out-removal'
import {
  asSender,
  channelsSentTo,
  harness,
  invoke,
  popOut,
  SESSION,
  takeReturned,
} from './session-pop-out.test-harness'

/*
 * Which removals are the user's own. A user's delete can remove Sessions it does not name (a
 * Queen's Workers), two removals of one Session can overlap, and a Host that never answers must not
 * mark a Session for good.
 */
const QUEEN = SessionId('queen')

function draftsWith(input: string) {
  const handover: SessionDraftHandover = {
    drafts: [{ position: 'main', projectPath: '/p', input, attachments: [], wagglePreset: null }],
    editedPending: false,
    previews: [],
  }
  return handover
}

/** The popped-out Session's drafts went with it: its page was asked to drop them. */
function discarded(window: Awaited<ReturnType<typeof popOut>>) {
  return channelsSentTo(window).some(
    ([channel, payload]) =>
      channel === 'session-pop-out:drafts-requested' &&
      Reflect.get(Object(payload), 'discard') === true,
  )
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
})

afterEach(() => {
  vi.useRealTimers()
})

describe('the user deleting a Queen whose Worker is popped out', () => {
  it('drops the Worker’s drafts when the Host deletes it with her', async () => {
    const worker = await popOut(SESSION, draftsWith('worker draft'))
    harness.popOutDrafts = draftsWith('worker draft')
    harness.controller.expectUserRemoval(QUEEN, 'delete')

    await harness.controller.sessionDeleted(SESSION)

    expect(discarded(worker)).toBe(true)
    await expect(takeReturned()).resolves.toEqual([])
  })

  it('still drops them when the Host’s event for the Worker comes after its answer', async () => {
    const worker = await popOut(SESSION, draftsWith('worker draft'))
    harness.controller.expectUserRemoval(QUEEN, 'delete')
    await harness.controller.discardSession(QUEEN, 'delete')

    vi.advanceTimersByTime(USER_REMOVAL_EVENT_GRACE_MS - 1)
    await harness.controller.sessionDeleted(SESSION)

    expect(discarded(worker)).toBe(true)
  })

  it('carries a Worker’s drafts the Host deletes once the user’s delete is long done', async () => {
    const worker = await popOut(SESSION, draftsWith('given'))
    harness.popOutDrafts = draftsWith('worker draft')
    harness.controller.expectUserRemoval(QUEEN, 'delete')
    await harness.controller.discardSession(QUEEN, 'delete')

    vi.advanceTimersByTime(USER_REMOVAL_EVENT_GRACE_MS)
    await harness.controller.sessionDeleted(SESSION)

    expect(discarded(worker)).toBe(false)
    await expect(takeReturned()).resolves.toEqual([
      { sessionId: SESSION, handover: draftsWith('worker draft'), sessionRemoved: true },
    ])
  })

  it('does not count an archive of another Session as the user’s removal of this one', async () => {
    const window = await popOut(SESSION, draftsWith('given'))
    harness.controller.expectUserRemoval(QUEEN, 'archive')
    await harness.controller.sessionDeleted(SESSION)
    expect(discarded(window)).toBe(false)
  })
})

describe('the user’s removal marks', () => {
  it('keeps one Session marked while a second removal of it is still under way', async () => {
    const window = await popOut(SESSION, draftsWith('given'))
    harness.controller.expectUserRemoval(SESSION, 'archive')
    harness.controller.expectUserRemoval(SESSION, 'archive')
    harness.controller.settleUserRemoval(SESSION, 'archive')

    await invoke('session-pop-out:close', asSender(window), {
      sessionId: SESSION,
      reason: 'session-gone',
    })

    expect(discarded(window)).toBe(true)
  })

  it('ends a mark the Host never answered after a bounded time', async () => {
    const window = await popOut(SESSION, draftsWith('given'))
    harness.popOutDrafts = draftsWith('latest')
    harness.controller.expectUserRemoval(SESSION, 'delete')

    vi.advanceTimersByTime(USER_REMOVAL_MARK_MS)
    await harness.controller.sessionDeleted(SESSION)

    expect(discarded(window)).toBe(false)
    await expect(takeReturned()).resolves.toEqual([
      { sessionId: SESSION, handover: draftsWith('latest'), sessionRemoved: true },
    ])
  })
})

// A Session deleted while its drafts wait ends its parked holds.
it('ends the parked holds of a Session the Host deletes after its pop-out closed', async () => {
  const window = await popOut(SESSION, draftsWith('given'))
  harness.popOutDrafts = draftsWith('latest')
  await invoke('session-pop-out:close', asSender(window), { sessionId: SESSION })
  expect(harness.dependencies.parkFollowUpEditHolds).toHaveBeenCalledOnce()

  await harness.controller.sessionDeleted(SESSION)

  expect(harness.dependencies.releaseParkedFollowUpEditHolds).toHaveBeenCalledWith(SESSION)
})
