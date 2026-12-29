import { SessionId } from '@shared/types/brand'
import type { VcsChangeRequest } from '@shared/types/git'
import { useState } from 'react'
import type { LinkedChangeRequestView } from '@/queries/linked-change-request-view'
import {
  useLinkedChangeRequestActions,
  useSessionLinkedChangeRequests,
} from '@/queries/linked-change-requests'

/** "Unlink from session" in the inspector's "More actions" menu, its run and what it answered. */
export interface InspectorUnlink {
  readonly label: string
  readonly pending: boolean
  /** Why the last unlink did not go through; null when it did or none ran. */
  readonly failure: string | null
  readonly run: () => void
}

/**
 * The request the inspector shows next: the first of the Session's other links in the panel's own
 * order (main first), else the first other link at all (a plain link, which the panel lists not).
 */
function nextRequest(
  remaining: readonly LinkedChangeRequestView[],
  panelOrder: readonly VcsChangeRequest[],
) {
  const urls = new Set(remaining.map((link) => link.url))
  return panelOrder.find((request) => urls.has(request.url))?.url ?? remaining[0]?.url ?? null
}

/**
 * Unlinks the shown request from the inspector's Session through the person's unlink (the Summary
 * row's), which asks nothing: linking the address again brings the request back. Once it is
 * unlinked, the inspector shows the Session's next linked request, or closes when there is none,
 * since the panel no longer reads a request the Session does not link. Null where the Session does
 * not link the shown request (the branch's request or an Output), as there is nothing to unlink.
 */
export function useInspectorUnlink({
  sessionId,
  linked,
  panelOrder,
  onSelectRequest,
  onClose,
}: {
  readonly sessionId: string | null
  readonly linked: LinkedChangeRequestView | null
  readonly panelOrder: readonly VcsChangeRequest[]
  readonly onSelectRequest: (url: string) => void
  readonly onClose: () => void
}) {
  const session = sessionId === null ? null : SessionId(sessionId)
  const { requests } = useSessionLinkedChangeRequests(session)
  // Bound to the Session only; it is never called without one.
  const actions = useLinkedChangeRequestActions(session ?? SessionId(''))
  /** The address of the request an unlink is on its way for. */
  const [pending, setPending] = useState<string | null>(null)
  // A failure belongs to the request it was about: the inspector may show another by then.
  const [failure, setFailure] = useState<{ readonly url: string; readonly message: string } | null>(
    null,
  )
  if (session === null || linked === null) return null
  const run = async () => {
    if (pending !== null) return
    const next = nextRequest(
      requests.filter((request) => request.key !== linked.key),
      panelOrder,
    )
    const url = linked.url
    setPending(url)
    setFailure((shown) => (shown?.url === url ? null : shown))
    try {
      const result = await actions.unlink({ url })
      if (result.status === 'failed') {
        setFailure({ url, message: result.message })
        return
      }
      if (next === null) onClose()
      else onSelectRequest(next)
    } finally {
      setPending((current) => (current === url ? null : current))
    }
  }
  const unlink: InspectorUnlink = {
    label: linked.watched ? 'Unlink and stop watching' : 'Unlink from session',
    pending: pending === linked.url,
    failure: failure?.url === linked.url ? failure.message : null,
    run: () => void run(),
  }
  return unlink
}
