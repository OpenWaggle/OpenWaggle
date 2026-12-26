import type { ChangeRequestLinkedSession } from '@shared/types/change-request-linked-sessions'
import { useState } from 'react'
import { useLinkedChangeRequestActions } from '@/queries/linked-change-requests'

/**
 * Starts or stops the linked Session's watch of the request (Change request watch), from the row's
 * Watch or its item in the ⋯ menu. A refusal's sentence goes to `onNotice`.
 */
export function useWatchToggle(
  session: ChangeRequestLinkedSession,
  url: string,
  onNotice: (message: string | null) => void,
) {
  const actions = useLinkedChangeRequestActions(session.sessionId)
  const [pending, setPending] = useState(false)
  const toggle = async () => {
    if (pending) return
    setPending(true)
    onNotice(null)
    try {
      const result = session.watching
        ? await actions.stopWatch({ url })
        : await actions.startWatch({ url }, 'checks')
      if (result.status === 'refused' || result.status === 'failed') {
        onNotice(result.message ?? 'The watch did not change.')
      }
    } finally {
      setPending(false)
    }
  }
  const title = session.watching
    ? `“${session.title}” is watching this request. Click to stop.`
    : `Watch until checks finish. “${session.title}” hears when they fail or pass.`
  return { pending, toggle, title, label: session.watching ? 'Watching' : 'Watch' }
}
