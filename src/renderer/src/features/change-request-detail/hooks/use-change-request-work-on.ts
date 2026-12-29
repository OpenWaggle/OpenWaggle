import type { SessionId } from '@shared/types/brand'
import { useWorkOnChangeRequest } from '@/queries/change-request-work-on'
import { useUIStore } from '@/shell/ui-store'
import { useLinkedSession } from './use-linked-session'

interface StartedWorkOn {
  readonly sessionId: SessionId
  readonly warning?: string
}

/**
 * The Sessions that link the request, "Work on this", and opening a Session as the Sidebar does.
 * A started Session opens at once; a refusal's sentence goes to `onNotice`. What went wrong once
 * the Session existed shows in a toast over the Session the person lands in, until dismissed.
 */
export function useChangeRequestWorkOn(url: string, onNotice: (message: string | null) => void) {
  const linked = useLinkedSession(url)
  const { start, pending } = useWorkOnChangeRequest()
  const open = linked.open
  const handleStarted = (result: StartedWorkOn) => {
    open(String(result.sessionId))
    if (result.warning !== undefined) {
      useUIStore.getState().showPersistentToast({
        message: result.warning,
        variant: 'error',
        persistent: true,
      })
    }
  }
  return {
    session: linked.session,
    onBranch: linked.onBranch,
    pending,
    open,
    handleStarted,
    start: async () => {
      if (pending) return
      onNotice(null)
      const result = await start(url)
      if (result.status === 'refused') {
        onNotice(result.message)
        return
      }
      handleStarted(result)
    },
  }
}
