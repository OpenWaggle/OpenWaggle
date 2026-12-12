import type { SessionId } from '@shared/types/brand'
import { useEffect, useEffectEvent } from 'react'
import { useSessionFollowUpQueue } from '@/features/chat/hooks'
import {
  selectQueuedMessageEdit,
  useQueuedMessageEditStore,
} from '../state/queued-message-edit-store'
import { keepEditAsDraft, setEdit, storedEdit } from './queued-message-edit-transitions'

/**
 * Adopts a Follow-up edit another window handed over with the Session's drafts (a Session pop-out,
 * `docs/specs/session-pop-out.md`): its draft already holds the edit and its stash the draft the
 * edit set aside, so only the hold moves, and this window renews it from now on (ADR 0044). An edit
 * that cannot be adopted, its hold ended on the way or the queue unread, keeps what was written as
 * the draft, with the draft it set aside, as an edit that can no longer be saved does in its own
 * window (`keepEditAsDraft`), and lets its hold go so the queue delivers. Mount once per Session
 * composer, beside `useAdoptHeldQueuedMessageEdit`, which leaves this edit alone.
 */
export function useAdoptHandedOverQueuedMessageEdit(sessionId: SessionId | null) {
  const queue = useSessionFollowUpQueue(sessionId)
  const edit = useQueuedMessageEditStore(
    selectQueuedMessageEdit(sessionId ? String(sessionId) : null),
  )
  const adoptHoldId = edit?.phase === 'beginning' ? (edit.adoptHoldId ?? null) : null

  const adopt = useEffectEvent(async (holdId: string) => {
    if (!sessionId || edit === null) return
    const { followUpId, contextKey } = edit
    await queue.refresh().catch(() => undefined)
    const resumed = queue.resumeEdit(followUpId)
    const adopted =
      resumed !== null &&
      resumed.holdId === holdId &&
      (await queue.adoptEdit(resumed).catch(() => false))
    const pending = storedEdit(sessionId)
    if (pending?.phase !== 'beginning' || pending.adoptHoldId !== holdId) return
    if (adopted && resumed !== null) {
      setEdit(sessionId, { phase: 'editing', followUpId, contextKey, based: resumed })
      return
    }
    keepEditAsDraft(sessionId, { contextKey })
    // Parked in the main process until adopted: a hold still live would keep the queue waiting.
    await queue.cancelEdit({ followUpId, holdId }).catch(() => undefined)
  })

  useEffect(() => {
    if (adoptHoldId !== null) void adopt(adoptHoldId)
  }, [adoptHoldId])
}
