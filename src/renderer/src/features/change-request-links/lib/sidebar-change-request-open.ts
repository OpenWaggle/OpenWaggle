import type { SessionId } from '@shared/types/brand'
import { type UseNavigateResult, useNavigate } from '@tanstack/react-router'
import { useBranchSummaryStore, useChatStore } from '@/features/chat/state'
import { useSessionStore } from '@/features/sessions/state'
import { api } from '@/shared/lib/ipc'
import { useRightSidebarCoordinator } from '@/shared/lib/right-sidebar-coordinator'
import { useUIStore } from '@/shell/ui-store'
import type { SidebarChangeRequestHost } from '../model/sidebar-change-request'

/** The chat route's request key for the Change request inspector (`routePanelRequestFromSearch`). */
const CHANGE_REQUEST_PANEL = 'change-request'

/**
 * Opens a Session with one of its linked requests in the Change request inspector, from its
 * sidebar row. Another Session is selected first, as its row press selects it (a branch draft or
 * summary prompt in progress is let go), and the inspector opens once its route shows it: in one
 * navigation, the route that was leaving could still restore its own panel over the request (seen
 * in the QA app, where the request came back as the Changes panel). The inspector is claimed
 * first, as the Summary's rows claim it, so it wins over a workspace panel.
 */
export async function openSessionChangeRequestInApp(
  navigate: UseNavigateResult<string>,
  sessionId: SessionId,
  url: string,
) {
  const params = { sessionId: String(sessionId) }
  if (String(useChatStore.getState().activeSessionId) !== String(sessionId)) {
    useBranchSummaryStore.getState().clearPrompt()
    const draftBranch = useSessionStore.getState().draftBranch
    if (draftBranch) useSessionStore.getState().clearDraftBranchForSession(draftBranch.sessionId)
    useChatStore.getState().setActiveSession(sessionId)
    await navigate({ to: '/sessions/$sessionId', params })
  }
  useRightSidebarCoordinator.getState().claimRoute(CHANGE_REQUEST_PANEL)
  useUIStore.getState().setLastRightSidebarPanel(CHANGE_REQUEST_PANEL)
  return navigate({
    to: '/sessions/$sessionId',
    params,
    search: (previous) => ({
      branch: previous.branch,
      node: previous.node,
      panel: CHANGE_REQUEST_PANEL,
      changeRequestUrl: url,
      changeRequestSessionId: String(sessionId),
    }),
  })
}

/** What the sidebar's change request card does with a request (`SidebarChangeRequestHost`). */
export function useSidebarChangeRequestHost() {
  const navigate = useNavigate()
  const showToast = useUIStore((state) => state.showToast)
  const host: SidebarChangeRequestHost = {
    openInApp: (sessionId, url) => openSessionChangeRequestInApp(navigate, sessionId, url),
    copyLink: (url) => {
      api.copyToClipboard(url)
      showToast(`Copied ${url}`, 'success')
    },
    showError: (message) => showToast(message, 'error'),
  }
  return host
}
