import type { SessionId } from '@shared/types/brand'
import { isIssueUrl } from '@shared/utils/issue-url'
import { invalidateLinkedChangeRequestSessions } from '@/queries/linked-change-request-events'
import { invalidateLinkedIssueSessions } from '@/queries/linked-issue-events'
import { api } from '@/shared/lib/ipc'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { useUIStore } from '@/shell/ui-store'
import type { MentionLinkPeers } from '../model/chunk-peers'

function showRefusal(message: string) {
  useUIStore.getState().showToast(message, 'error')
}

async function linkOne(sessionId: SessionId, url: string) {
  const issue = isIssueUrl(url)
  try {
    const result = issue
      ? await api.linkIssue(sessionId, { url })
      : await api.linkChangeRequest(sessionId, { url })
    if (result.status === 'refused') showRefusal(result.message)
    return { linked: result.status === 'linked', issue }
  } catch (error) {
    showRefusal(
      ipcFailureMessage(
        error,
        issue
          ? 'Could not link the mentioned issue to this session.'
          : 'Could not link the mentioned request to this session.',
      ),
    )
    return { linked: false, issue }
  }
}

export async function linkWhenDelivered(
  urls: readonly string[],
  delivered: Promise<boolean>,
  peers: MentionLinkPeers,
) {
  if (!(await delivered.catch(() => false))) return
  const sessionId = peers.deliveredTo()
  if (sessionId === null) return
  const results = await Promise.all(urls.map((url) => linkOne(sessionId, url)))
  if (results.some((r) => r.linked && !r.issue)) {
    await invalidateLinkedChangeRequestSessions(peers.queryClient, [sessionId])
  }
  if (results.some((r) => r.linked && r.issue)) {
    await invalidateLinkedIssueSessions(peers.queryClient, [sessionId])
  }
}
