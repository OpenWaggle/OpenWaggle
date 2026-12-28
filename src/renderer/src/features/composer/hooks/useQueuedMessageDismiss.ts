import type { SessionId } from '@shared/types/brand'
import type { SessionFollowUpQueueSnapshot } from '@/features/chat/hooks'
import { attempt } from '@/shared/lib/async-outcome'
import {
  beginQueuedMessageWithdrawal,
  inQueueChangeOrder,
  settledQueueRevision,
} from '../state/queued-message-changes-store'

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

interface QueuedMessageDismissDeps {
  /** Withdraws the message on the Host and reads the queue again, whatever it answered. */
  readonly withdraw: (followUpId: string) => Promise<void>
  /** The queue the last read left in the cache. */
  readonly current: () => SessionFollowUpQueueSnapshot
  /** Ends this window's edit of the message, keeping its text as a draft. */
  readonly endWithdrawnEdit: (followUpId: string) => void
  readonly onToast: (message: string) => void
}

/**
 * Dismissing a queued message from the dock. It leaves the dock at the click and comes back only
 * if the Host refuses, once the queue was read again; a toast says why. An edit of it ends,
 * keeping its text as a draft, only once the Host withdrew it.
 */
export function useQueuedMessageDismiss(
  sessionId: SessionId | null,
  { withdraw, current, endWithdrawnEdit, onToast }: QueuedMessageDismissDeps,
) {
  return (followUpId: string) => {
    if (!sessionId) return
    const endWithdrawal = beginQueuedMessageWithdrawal(sessionId, followUpId)
    void inQueueChangeOrder(sessionId, async () => {
      const sentOn = current().revision
      const withdrawn = await attempt(() => withdraw(followUpId))
      endWithdrawal(settledQueueRevision(current().revision, withdrawn.ok ? sentOn : null))
      if (withdrawn.ok) endWithdrawnEdit(followUpId)
      else onToast(errorMessage(withdrawn.error))
    })
  }
}
