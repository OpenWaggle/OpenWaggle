import { useWorkOnChangeRequest } from '@/queries/change-request-work-on'
import { useLinkedSession } from './use-linked-session'

/**
 * The Sessions that link the request, "Work on this", and opening a Session as the Sidebar does.
 * A started Session opens at once; a refusal's sentence goes to `onNotice`.
 */
export function useChangeRequestWorkOn(url: string, onNotice: (message: string | null) => void) {
  const linked = useLinkedSession(url)
  const { start, pending } = useWorkOnChangeRequest()
  const open = linked.open
  return {
    session: linked.session,
    onBranch: linked.onBranch,
    pending,
    open,
    start: async () => {
      if (pending) return
      onNotice(null)
      const result = await start(url)
      if (result.status === 'started') open(String(result.sessionId))
      else onNotice(result.message)
    },
  }
}
