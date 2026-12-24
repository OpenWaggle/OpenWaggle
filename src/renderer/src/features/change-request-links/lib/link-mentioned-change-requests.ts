import type { SessionId } from '@shared/types/brand'
import { invalidateLinkedChangeRequestSessions } from '@/queries/linked-change-request-events'
import { api } from '@/shared/lib/ipc'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { useUIStore } from '@/shell/ui-store'
import type { MentionLinkPeers } from '../model/chunk-peers'

function showRefusal(message: string) {
  useUIStore.getState().showToast(message, 'error')
}

/** Links one request as the person's, telling them only when the Host refused. */
async function linkOne(sessionId: SessionId, url: string) {
  try {
    const result = await api.linkChangeRequest(sessionId, { url })
    if (result.status === 'refused') showRefusal(result.message)
    return result.status === 'linked'
  } catch (error) {
    showRefusal(ipcFailureMessage(error, 'Could not link the mentioned request to this session.'))
    return false
  }
}

/**
 * Once the message is delivered, links each mentioned request to its Session, recorded as the
 * person's (the window's link channel carries no source). A refused link never fails the message:
 * it is a toast, as a refused model pick is.
 */
export async function linkWhenDelivered(
  urls: readonly string[],
  delivered: Promise<boolean>,
  peers: MentionLinkPeers,
) {
  if (!(await delivered.catch(() => false))) return
  const sessionId = peers.deliveredTo()
  if (sessionId === null) return
  const linked = await Promise.all(urls.map((url) => linkOne(sessionId, url)))
  if (linked.some(Boolean)) {
    await invalidateLinkedChangeRequestSessions(peers.queryClient, [sessionId])
  }
}
