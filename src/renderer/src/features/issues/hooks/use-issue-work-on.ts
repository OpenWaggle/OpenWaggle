import type { SessionId } from '@shared/types/brand'
import type { IssuePageDetail } from '@shared/types/issue-page'
import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { startSessionDraftText } from '@/features/chat/lib'
import { useChatStore } from '@/features/chat/state'
import { issuePageKeys } from '@/queries/issue-page-keys'
import { useWorkOnIssue } from '@/queries/issue-work-on'
import { useUIStore } from '@/shell/ui-store'
import { issueCloneRepository, issueWorkOnSeed } from '../lib/issue-work-on'

interface StartedWorkOn {
  readonly sessionId: SessionId
  readonly warning?: string
}

/**
 * "Work on this" for an issue, and opening its Session as the Sidebar does. A started Session opens
 * at once with its composer seeded from the issue (title, address, a bounded excerpt of the
 * description) for the person to edit and send; nothing is sent. A refusal's sentence goes to
 * `onNotice`. What went wrong once the Session existed shows in a toast over the Session the
 * person lands in, until dismissed. `cloneRepository` is the repository the "Clone and work on
 * this" dialog names, or null when the issue's tracker is one OpenWaggle cannot clone from.
 */
export function useIssueWorkOn(page: IssuePageDetail, onNotice: (message: string | null) => void) {
  const { detail } = page
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { start, pending } = useWorkOnIssue()
  const handleStarted = (result: StartedWorkOn) => {
    startSessionDraftText(result.sessionId, issueWorkOnSeed(detail))
    useChatStore.getState().setActiveSession(result.sessionId)
    void navigate({ to: '/sessions/$sessionId', params: { sessionId: String(result.sessionId) } })
    if (result.warning !== undefined) {
      useUIStore.getState().showPersistentToast({
        message: result.warning,
        variant: 'error',
        persistent: true,
      })
    }
  }
  return {
    pending,
    cloneRepository: issueCloneRepository(detail),
    handleStarted,
    /** The new project changes which repositories the issue lists and its own read name a project. */
    onProjectAdded: () => {
      void queryClient.invalidateQueries({ queryKey: issuePageKeys.lists })
      void queryClient.invalidateQueries({ queryKey: issuePageKeys.issueRoot(detail.url) })
      void queryClient.invalidateQueries({ queryKey: issuePageKeys.linkedSessionsRoot })
    },
    start: async () => {
      if (pending) return
      onNotice(null)
      const result = await start(detail.url)
      if (result.status === 'refused') {
        onNotice(result.message)
        return
      }
      handleStarted(result)
    },
  }
}
