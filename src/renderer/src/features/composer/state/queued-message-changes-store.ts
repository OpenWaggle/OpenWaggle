import type { SessionId } from '@shared/types/brand'
import { create } from 'zustand'
import { moveQueuedMessage, type QueuedMessageAnchor } from '../lib/queued-message-order'

/** A withdrawal or move the dock shows before the Host has it. */
type PendingQueuedMessageChange = (
  | { readonly kind: 'withdraw'; readonly followUpId: string }
  | { readonly kind: 'move'; readonly followUpId: string; readonly anchor: QueuedMessageAnchor }
) & {
  readonly id: number
  /**
   * The queue revision read once the Host answered. The dock stops showing the change when the
   * queue it draws has that revision: the query cache tells the dock on a later task than the
   * read ends, and ending at once showed the old queue for a frame.
   */
  readonly settledRevision?: number
}

/** What the dock shows of one Session's queue ahead of the Host, in the order it was made. */
export type QueuedMessageChanges = readonly PendingQueuedMessageChange[]

interface QueuedMessageChangesState {
  readonly sessions: ReadonlyMap<SessionId, QueuedMessageChanges>
}

const NO_CHANGES: QueuedMessageChanges = []

/**
 * How long a settled change is kept for the dock to catch up with the queue it settled at. The
 * cache tells the dock a task later; this only bounds a queue whose revision went back (a new
 * Host), which the revision would never reach.
 */
const SETTLED_CHANGE_KEPT_MS = 2_000

/**
 * How long an accepted change is kept when the read after it failed. The next queue event or read
 * draws it long before; this bounds one that never comes, so no entry stays for the window's life.
 */
const UNREAD_CHANGE_KEPT_MS = 60_000

/**
 * Withdrawals and moves made in the queue dock that the Host has not settled. The dock applies
 * them where it draws the rows, on top of the Host's queue, never into the query cache: a queue
 * read that lands meanwhile cannot bring a withdrawn message back or undo a move, and a refused
 * change only has to stop being applied. A message the Host started, steered or withdrew
 * meanwhile is not in its queue, so no change can bring it back.
 */
export const useQueuedMessageChangesStore = create<QueuedMessageChangesState>(() => ({
  sessions: new Map(),
}))

let nextChangeId = 1

function changeSession(
  sessionId: SessionId,
  change: (current: QueuedMessageChanges) => QueuedMessageChanges,
) {
  useQueuedMessageChangesStore.setState(({ sessions }) => {
    const next = new Map(sessions)
    const changed = change(sessions.get(sessionId) ?? NO_CHANGES)
    if (changed.length === 0) next.delete(sessionId)
    else next.set(sessionId, changed)
    return { sessions: next }
  })
}

/**
 * Shows a change in the dock. Returns the function that ends it, given the queue revision read
 * after the Host answered and, when the Host accepted it, the revision it was sent on. The change
 * then goes once the dock draws that queue.
 *
 * A read that fails after the Host accepted the change leaves the queue from before it in the
 * cache, and ending there showed the old queue again. The change then stays until a queue past
 * `acceptedAt` is drawn (`UNREAD_CHANGE_KEPT_MS`).
 */
function beginChange(
  sessionId: SessionId,
  change:
    | { readonly kind: 'withdraw'; readonly followUpId: string }
    | { readonly kind: 'move'; readonly followUpId: string; readonly anchor: QueuedMessageAnchor },
) {
  const id = nextChangeId
  nextChangeId += 1
  changeSession(sessionId, (current) => [...current, { ...change, id }])
  let ended = false
  return (read: number, acceptedAt: number | null) => {
    if (ended) return
    ended = true
    const readFailed = acceptedAt !== null && read <= acceptedAt
    const settledRevision = readFailed ? acceptedAt + 1 : read
    changeSession(sessionId, (current) =>
      current.map((entry) => (entry.id === id ? { ...entry, settledRevision } : entry)),
    )
    setTimeout(
      () => {
        changeSession(sessionId, (current) => current.filter((entry) => entry.id !== id))
      },
      readFailed ? UNREAD_CHANGE_KEPT_MS : SETTLED_CHANGE_KEPT_MS,
    )
  }
}

/** Hides a message from the dock until the Host answered (see `beginChange`). */
export function beginQueuedMessageWithdrawal(sessionId: SessionId, followUpId: string) {
  return beginChange(sessionId, { kind: 'withdraw', followUpId })
}

/** Shows a move in the dock until the Host answered (see `beginChange`). */
export function beginQueuedMessageMove(
  sessionId: SessionId,
  followUpId: string,
  anchor: QueuedMessageAnchor,
) {
  return beginChange(sessionId, { kind: 'move', followUpId, anchor })
}

export function selectQueuedMessageChanges(sessionId: SessionId | null) {
  return (state: QueuedMessageChangesState) =>
    (sessionId ? state.sessions.get(sessionId) : undefined) ?? NO_CHANGES
}

/**
 * The queue as the dock shows it: withdrawn messages left out, then each move made again on what
 * is left. A move is anchored to a neighbour, so making it again on a queue that already has it
 * changes nothing, and one whose message or neighbour left the queue is skipped. Changes settled
 * at `revision` or before are the Host's queue already.
 */
export function withQueuedMessageChanges<T extends { readonly id: string }>(
  items: readonly T[],
  changes: QueuedMessageChanges,
  revision: number,
) {
  const pending = changes.filter(
    (change) => change.settledRevision === undefined || change.settledRevision > revision,
  )
  if (pending.length === 0) return items
  const withdrawn = new Set(
    pending.flatMap((change) => (change.kind === 'withdraw' ? [change.followUpId] : [])),
  )
  const kept = items.filter((item) => !withdrawn.has(item.id))
  let order = kept.map((item) => item.id)
  for (const change of pending) {
    if (change.kind !== 'move') continue
    order = moveQueuedMessage(order, new Set(), change.followUpId, change.anchor)?.order ?? order
  }
  const byId = new Map(kept.map((item) => [item.id, item]))
  return order.flatMap((id) => byId.get(id) ?? [])
}

const sessionChains = new Map<SessionId, Promise<void>>()

/**
 * Sends one Session's queue changes (moves and withdrawals) to the Host one after another, so each
 * is planned on the queue the one before left, rapid moves end in the order the person made them,
 * and a move made before a withdrawal still finds its message.
 */
export function inQueueChangeOrder(sessionId: SessionId, change: () => Promise<void>) {
  const previous = sessionChains.get(sessionId)
  // With none waiting, the change starts now, in the click.
  const next = previous ? previous.then(change, change) : change()
  sessionChains.set(sessionId, next)
  const forget = () => {
    if (sessionChains.get(sessionId) === next) sessionChains.delete(sessionId)
  }
  void next.then(forget, forget)
  return next
}
