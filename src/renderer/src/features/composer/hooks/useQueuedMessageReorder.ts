import type { SessionId } from '@shared/types/brand'
import {
  SessionControlRejectedError,
  type SessionFollowUpQueueSnapshot,
  useSessionFollowUpQueue,
} from '@/features/chat/hooks'
import { selectPendingSteerFollowUps, useOptimisticSteerStore } from '@/features/chat/state'
import { attempt } from '@/shared/lib/async-outcome'
import {
  moveQueuedMessage,
  type QueuedMessageAnchor,
  type QueuedMessageMove,
} from '../lib/queued-message-order'
import {
  beginQueuedMessageMove,
  inQueueChangeOrder,
  settledQueueRevision,
} from '../state/queued-message-changes-store'

export const MOVE_NOT_APPLIED_MESSAGE =
  'The queue changed before your move could be applied. Check the order and try again.'

function isStaleRevision(error: unknown) {
  return error instanceof SessionControlRejectedError && error.code === 'queue_revision_changed'
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

/** Messages reserved by a pending steering promotion, read now: they are locked in place. */
function lockedIds(sessionId: SessionId) {
  return new Set(selectPendingSteerFollowUps(sessionId)(useOptimisticSteerStore.getState()))
}

/** The move on the Host's queue, or why there is none: already made, or no longer possible. */
function planMove(
  sessionId: SessionId,
  snapshot: SessionFollowUpQueueSnapshot,
  followUpId: string,
  anchor: QueuedMessageAnchor,
) {
  const locks = lockedIds(sessionId)
  const movable = new Set(snapshot.items.map((item) => item.id).filter((id) => !locks.has(id)))
  if (!movable.has(followUpId) || !movable.has(anchor.followUpId)) return 'gone' as const
  const ids = snapshot.items.map((item) => item.id)
  return moveQueuedMessage(ids, locks, followUpId, anchor) ?? ('made' as const)
}

interface QueueMoveHost {
  readonly current: () => SessionFollowUpQueueSnapshot
  readonly refresh: () => Promise<SessionFollowUpQueueSnapshot | undefined>
  readonly reorder: (order: readonly string[], revision: number) => Promise<void>
  readonly onToast: (message: string) => void
}

/**
 * Replays a move once against the re-read queue; kept out of the hook (see `attempt`). Resolves the
 * revision the Host accepted it on, or null.
 */
async function retryAgainstFreshQueue(
  id: SessionId,
  followUpId: string,
  anchor: QueuedMessageAnchor,
  { refresh, reorder, onToast }: QueueMoveHost,
) {
  try {
    const fresh = await refresh()
    const planned = fresh ? planMove(id, fresh, followUpId, anchor) : 'gone'
    if (planned === 'gone') {
      onToast(MOVE_NOT_APPLIED_MESSAGE)
      return null
    }
    // The queue already has this order: someone made the same move.
    if (planned === 'made' || !fresh) return null
    await reorder(planned.order, fresh.revision)
    return fresh.revision
  } catch (error) {
    onToast(isStaleRevision(error) ? MOVE_NOT_APPLIED_MESSAGE : errorMessage(error))
    return null
  }
}

/**
 * Asks the Host for one move, planned on the queue it has now. When another change landed first,
 * the move is replayed once against the refetched queue (same neighbour, fresh locks); the user
 * hears about it only when it still cannot be applied (either message left the queue). Resolves
 * the revision the Host accepted it on, or null.
 */
async function sendMove(
  sessionId: SessionId,
  followUpId: string,
  anchor: QueuedMessageAnchor,
  host: QueueMoveHost,
) {
  const snapshot = host.current()
  const planned = planMove(sessionId, snapshot, followUpId, anchor)
  if (planned === 'gone') {
    host.onToast(MOVE_NOT_APPLIED_MESSAGE)
    return null
  }
  if (planned === 'made') return null
  const moved = await attempt(() => host.reorder(planned.order, snapshot.revision))
  if (moved.ok) return snapshot.revision
  if (isStaleRevision(moved.error)) {
    return retryAgainstFreshQueue(sessionId, followUpId, anchor, host)
  }
  host.onToast(errorMessage(moved.error))
  return null
}

/**
 * Follow-up reordering from the queue dock, by drag or by Move up / Move down.
 *
 * The dock shows a move at once, on the order it shows (`visible`), and returns where the message
 * landed. The Host then gets the moves one after another, each revision-guarded and planned on
 * the queue the one before left. A move stops being shown once the queue was read again after
 * the Host answered, so the dock then shows the Host's order whatever it decided.
 */
export function useQueuedMessageReorder(
  sessionId: SessionId | null,
  visible: readonly { readonly id: string }[],
  onToast: (message: string) => void,
) {
  const { current, refresh, reorder } = useSessionFollowUpQueue(sessionId)

  function move(followUpId: string, anchor: QueuedMessageAnchor) {
    if (!sessionId) return null
    const shown: QueuedMessageMove | null = moveQueuedMessage(
      visible.map((item) => item.id),
      new Set(),
      followUpId,
      anchor,
    )
    if (!shown) return null
    const endMove = beginQueuedMessageMove(sessionId, followUpId, anchor)
    const host = { current, refresh, reorder, onToast }
    void inQueueChangeOrder(sessionId, () =>
      sendMove(sessionId, followUpId, anchor, host).then(
        (acceptedAt) => endMove(settledQueueRevision(current().revision, acceptedAt)),
        (error: unknown) => {
          endMove(current().revision)
          onToast(errorMessage(error))
        },
      ),
    )
    return shown
  }

  return { move }
}
