import { SessionId } from '@shared/types/brand'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  SessionControlRejectedError,
  type SessionFollowUpQueueSnapshot,
} from '@/features/chat/hooks'
import { useOptimisticSteerStore } from '@/features/chat/state'
import { queueItem, snapshotOf } from '../../hooks/__tests__/queued-message-edit.test-support'
import { MOVE_NOT_APPLIED_MESSAGE } from '../../hooks/useQueuedMessageReorder'
import { useQueuedMessageChangesStore } from '../../state/queued-message-changes-store'
import { QueuedMessages } from '../QueuedMessages'

/**
 * The Host's queue as the dock sees it: a read puts the queue in the cache (`current`) at once,
 * and the cache tells the dock later (`deliver`), as TanStack Query's notify manager does a task
 * later.
 */
const host = vi.hoisted(() => {
  const listeners = new Set<() => void>()
  const empty: SessionFollowUpQueueSnapshot = {
    state: 'running',
    revision: 0,
    activeRunId: null,
    items: [],
    waitingOnEdit: false,
  }
  const mock = {
    cache: empty,
    rendered: empty,
    withdraw: vi.fn<(followUpId: string) => Promise<void>>(),
    reorder: vi.fn<(order: readonly string[], revision: number) => Promise<void>>(),
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    /** A queue read landed: in the cache now, in the dock once delivered. */
    land(snapshot: SessionFollowUpQueueSnapshot) {
      mock.cache = snapshot
    },
    /** The cache tells the dock what it holds. */
    deliver() {
      mock.rendered = mock.cache
      for (const listener of listeners) listener()
    },
  }
  return mock
})

vi.mock('@/features/chat/hooks/useSessionFollowUpQueue', async (importOriginal) => {
  const { useSyncExternalStore } = await import('react')
  return {
    ...(await importOriginal<object>()),
    useSessionFollowUpQueue: () => ({
      snapshot: useSyncExternalStore(host.subscribe, () => host.rendered),
      error: null,
      current: () => host.cache,
      refresh: () => Promise.resolve(host.cache),
      withdraw: host.withdraw,
      reorder: host.reorder,
    }),
  }
})

const SESSION = SessionId('session-a')
const A = queueItem({ id: 'a', text: 'first' })
const B = queueItem({ id: 'b', text: 'second' })
const C = queueItem({ id: 'c', text: 'third' })
const toast = vi.fn()

function startWith(snapshot: SessionFollowUpQueueSnapshot) {
  host.cache = snapshot
  host.rendered = snapshot
}

function renderDock() {
  return render(
    <QueuedMessages sessionId={SESSION} onSteer={vi.fn()} isStreaming onToast={toast} />,
  )
}

function shown() {
  return [...document.querySelectorAll<HTMLElement>('[data-qa="queued-message-row"]')].map((row) =>
    row.getAttribute('data-follow-up-id'),
  )
}

function dismiss(text: string) {
  fireEvent.click(screen.getByRole('button', { name: `Dismiss queued message: ${text}` }))
}

async function move(text: string, direction: 'Move up' | 'Move down') {
  fireEvent.click(screen.getByRole('button', { name: `Reorder ${text}` }))
  fireEvent.click(await screen.findByRole('menuitem', { name: direction }))
}

/** Lets promise callbacks run; the cache has not told the dock yet. */
async function settleMicrotasks() {
  await act(async () => {
    for (let index = 0; index < 10; index += 1) await Promise.resolve()
  })
}

/** Lets the cache tell the dock what it read. */
async function deliverReads() {
  await act(async () => host.deliver())
}

/** Every Host call a test left unanswered: answered after it, so the next one's changes run. */
const unanswered: PromiseWithResolvers<void>[] = []

/** A Host call that answers when the test says so. */
function answerLater(mock: typeof host.withdraw | typeof host.reorder) {
  const answers: PromiseWithResolvers<void>[] = []
  mock.mockImplementation(() => {
    const answer = Promise.withResolvers<void>()
    answers.push(answer)
    unanswered.push(answer)
    return answer.promise
  })
  return answers
}

afterEach(async () => {
  vi.useRealTimers()
  for (const answer of unanswered.splice(0)) answer.resolve()
  await settleMicrotasks()
})

beforeEach(() => {
  startWith(snapshotOf([A, B, C], 4))
  host.withdraw.mockReset()
  host.reorder.mockReset()
  toast.mockClear()
  useQueuedMessageChangesStore.setState({ sessions: new Map() })
  useOptimisticSteerStore.setState({ pendingPromotions: new Map() })
})

describe('dismissing a queued message', () => {
  it('takes it away at the click and keeps it away once the Host withdrew it', async () => {
    const answers = answerLater(host.withdraw)
    renderDock()

    dismiss('second')

    expect(shown()).toEqual(['a', 'c'])
    expect(host.withdraw).toHaveBeenCalledWith('b')
    // A read that started before the withdrawal lands: the message stays away.
    host.land(snapshotOf([A, B, C], 4))
    await deliverReads()
    expect(shown()).toEqual(['a', 'c'])

    host.land(snapshotOf([A, C], 5))
    await act(async () => answers[0]?.resolve())
    // Answered and read again, but the cache has not told the dock yet: no frame of the old queue.
    await settleMicrotasks()
    expect(shown()).toEqual(['a', 'c'])
    await deliverReads()
    expect(shown()).toEqual(['a', 'c'])
    expect(toast).not.toHaveBeenCalled()
  })

  // A refetch that fails resolves with the queue from before, at the old revision.
  it('keeps accepted changes shown when the queue read after them fails', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    host.withdraw.mockResolvedValue(undefined)
    host.reorder.mockResolvedValue(undefined)
    renderDock()

    dismiss('first')
    await settleMicrotasks()
    await deliverReads()
    expect(shown()).toEqual(['b', 'c'])

    await move('third', 'Move up')
    await settleMicrotasks()
    await deliverReads()
    expect(shown()).toEqual(['c', 'b'])

    // Nothing has read the queue again: the accepted changes outlast the 2 s of a settled one.
    await act(() => vi.advanceTimersByTimeAsync(3_000))
    expect(shown()).toEqual(['c', 'b'])

    host.land(snapshotOf([C, B], 6))
    await deliverReads()
    expect(shown()).toEqual(['c', 'b'])
    // Nor are they kept for good.
    await act(() => vi.advanceTimersByTimeAsync(60_000))
    expect(useQueuedMessageChangesStore.getState().sessions.size).toBe(0)
  })

  it('brings back only the refused message, with the reason, while another stays away', async () => {
    const answers = answerLater(host.withdraw)
    renderDock()

    dismiss('first')
    dismiss('third')
    expect(shown()).toEqual(['b'])

    await act(async () => answers[0]?.reject(new Error('The Host is busy.')))
    // Changes reach the Host one after another: the second goes once the first is answered.
    await settleMicrotasks()
    expect(toast).toHaveBeenCalledWith('The Host is busy.')
    expect(shown()).toEqual(['a', 'b'])
    expect(host.withdraw).toHaveBeenLastCalledWith('c')
  })

  it('never brings back a message the Host started meanwhile', async () => {
    const answers = answerLater(host.withdraw)
    renderDock()

    dismiss('first')
    // The Host started it before the withdrawal reached it, and refuses the withdrawal.
    host.land(snapshotOf([B, C], 5))
    await act(async () =>
      answers[0]?.reject(new SessionControlRejectedError('queue-withdraw', 'follow_up_not_found')),
    )
    await settleMicrotasks()
    await deliverReads()

    expect(shown()).toEqual(['b', 'c'])
  })
})

describe('moving a queued message', () => {
  it('shows the new order at the click and keeps it while the Host answers', async () => {
    const answers = answerLater(host.reorder)
    renderDock()

    await move('third', 'Move up')

    expect(shown()).toEqual(['a', 'c', 'b'])
    expect(host.reorder).toHaveBeenCalledWith(['a', 'c', 'b'], 4)
    host.land(snapshotOf([A, C, B], 5))
    await act(async () => answers[0]?.resolve())
    await settleMicrotasks()
    expect(shown()).toEqual(['a', 'c', 'b'])
    await deliverReads()
    expect(shown()).toEqual(['a', 'c', 'b'])
  })

  it('puts back only the refused move, with the reason, keeping a dismissal made meanwhile', async () => {
    const moves = answerLater(host.reorder)
    answerLater(host.withdraw)
    renderDock()

    await move('third', 'Move up')
    dismiss('first')
    expect(shown()).toEqual(['c', 'b'])

    await act(async () => moves[0]?.reject(new Error('Queue is locked.')))
    await settleMicrotasks()

    expect(toast).toHaveBeenCalledWith('Queue is locked.')
    expect(shown()).toEqual(['b', 'c'])
  })

  it('sends rapid moves one after another, each on the queue the one before left', async () => {
    const answers = answerLater(host.reorder)
    renderDock()

    await move('third', 'Move up')
    await move('third', 'Move up')

    expect(shown()).toEqual(['c', 'a', 'b'])
    expect(host.reorder).toHaveBeenCalledTimes(1)
    host.land(snapshotOf([A, C, B], 5))
    await act(async () => answers[0]?.resolve())
    await settleMicrotasks()

    expect(host.reorder).toHaveBeenLastCalledWith(['c', 'a', 'b'], 5)
    host.land(snapshotOf([C, A, B], 6))
    await act(async () => answers[1]?.resolve())
    await settleMicrotasks()
    await deliverReads()
    expect(shown()).toEqual(['c', 'a', 'b'])
  })

  it("settles on the Host's order when a conflicting change makes the move impossible", async () => {
    host.reorder.mockImplementation(() => {
      // Another window withdrew the neighbour first.
      host.land(snapshotOf([A, C], 5))
      return Promise.reject(
        new SessionControlRejectedError('queue-reorder', 'queue_revision_changed'),
      )
    })
    renderDock()

    await move('second', 'Move up')
    expect(shown()).toEqual(['b', 'a', 'c'])
    await settleMicrotasks()
    await deliverReads()

    expect(toast).toHaveBeenCalledWith(MOVE_NOT_APPLIED_MESSAGE)
    expect(shown()).toEqual(['a', 'c'])
    expect(host.reorder).toHaveBeenCalledTimes(1)
    expect(within(document.body).queryByText('second')).not.toBeInTheDocument()
  })
})
