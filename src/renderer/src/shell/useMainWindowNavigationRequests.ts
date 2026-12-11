import { SessionNodeId } from '@shared/types/brand'
import type { MainWindowNavigationRequest } from '@shared/types/session-pop-out'
import { useNavigate, useRouter } from '@tanstack/react-router'
import { useEffect } from 'react'
import { startSessionDraftText } from '@/features/chat/lib'
import { useChatStore } from '@/features/chat/state'
import { useDiffScopeStore } from '@/features/diff-panel'
import { receiveReturnedSessionDrafts } from '@/features/session-pop-out'
import { useSessionStore } from '@/features/sessions/state'
import { usePreferencesStore } from '@/features/settings/state'
import { openProjectInDraft, storeProjectDraftNavigation } from '@/features/sidebar/hooks'
import { api } from '@/shared/lib/ipc'
import { createRendererLogger } from '@/shared/lib/logger'
import {
  navigateKeepingRequestedPanel,
  ROUTE_PANEL_SEARCH_KEYS,
} from '@/shared/lib/session-switch-panel'
import { revealWhenSessionOpens } from './session-open-reveal'

const logger = createRendererLogger('main-window-navigation-requests')

type Router = ReturnType<typeof useRouter>
type Navigate = ReturnType<typeof useNavigate>
type OpenSessionRequest = Extract<MainWindowNavigationRequest, { readonly kind: 'open-session' }>

/** Requests are opened one after another so two quick ones cannot interleave. */
let openQueue = Promise.resolve()

/** Whether the query names a panel of its own, which the main window then keeps. */
function namesPanel(search: string) {
  const params = new URLSearchParams(search)
  return ROUTE_PANEL_SEARCH_KEYS.some((key) => params.has(key))
}

/**
 * What the pop-out asked to see once the Session is open. A turn's diff is picked now, so the diff
 * panel the query opens shows it; the rest waits until the Session has opened here.
 */
function prepareReveal(request: OpenSessionRequest) {
  const { reveal, sessionId } = request
  if (reveal === undefined) return
  if (reveal.kind === 'turn-diff') {
    useDiffScopeStore
      .getState()
      .selectTurn(String(sessionId), reveal.turnId, reveal.filePath ?? undefined)
    return
  }
  revealWhenSessionOpens(String(sessionId), reveal)
}

/**
 * Opens a Session the pop-out asked for: Return to app, a click it cannot show, a link to another
 * Session, or a fork or clone made there, whose drafted text the copy's composer starts with. The
 * pop-out's router applies no panel memory, so the query carries only what was asked; this window
 * builds the rest, its own panel memory included. Drafts that came back with the Session are filed
 * first, so its composer opens with them, and a draft branch the pop-out was on opens last.
 */
async function openRequestedSession(router: Router, request: OpenSessionRequest) {
  await receiveReturnedSessionDrafts()
  if (request.draftText !== undefined) startSessionDraftText(request.sessionId, request.draftText)
  prepareReveal(request)
  useChatStore.getState().setActiveSession(request.sessionId)
  const href = `/sessions/${encodeURIComponent(request.sessionId)}${request.search}`
  let navigation: Promise<void> = Promise.resolve()
  const navigate = () => {
    navigation = router.navigate({ href })
  }
  if (namesPanel(request.search)) navigateKeepingRequestedPanel(navigate)
  else navigate()
  await navigation
  // Once the route is on the Session: set while it showed something else, the route would drop it.
  const sourceNodeId = request.draftBranchSourceNodeId
  if (sourceNodeId === undefined) return
  useSessionStore
    .getState()
    .setDraftBranch({ sessionId: request.sessionId, sourceNodeId: SessionNodeId(sourceNodeId) })
}

/**
 * Acts on what the Session pop-out asked of the main window (`docs/specs/session-pop-out.md`):
 * open a Session, start a new session in a project, as the sidebar does, or open any other
 * location, such as Settings.
 */
function actOnRequest(router: Router, navigate: Navigate, request: MainWindowNavigationRequest) {
  if (request.kind === 'open-session') return openRequestedSession(router, request)
  if (request.kind === 'location') return router.navigate({ href: request.href })
  if (request.projectPath !== null) {
    return openProjectInDraft(storeProjectDraftNavigation(navigate), request.projectPath)
  }
  useChatStore.getState().startDraftSession(null)
  return router.navigate({ to: '/' })
}

/** Takes the waiting requests and acts on each in turn, until none waits. */
async function actOnWaitingRequests(router: Router, navigate: Navigate) {
  const request = await api.takeMainWindowNavigationRequest()
  if (!request) return
  // One request that fails leaves the later ones to run.
  await Promise.resolve(actOnRequest(router, navigate, request)).catch((error: unknown) => {
    logger.warn('Failed to act on a request for the main window', {
      kind: request.kind,
      error: String(error),
    })
  })
  await actOnWaitingRequests(router, navigate)
}

/**
 * Takes what the main process asked the main window to do. Requests are pulled, as Session links
 * are: one asked while this window was still loading, or opened again for it, is waiting.
 */
export function useMainWindowNavigationRequests() {
  const router = useRouter()
  const navigate = useNavigate()
  const settingsLoaded = usePreferencesStore((state) => state.isLoaded)

  useEffect(() => {
    if (!settingsLoaded) return
    const open = () => {
      openQueue = openQueue
        .then(() => actOnWaitingRequests(router, navigate))
        .catch((error: unknown) => {
          logger.warn('Failed to take the requests for the main window', { error: String(error) })
        })
    }
    open()
    return api.onMainWindowNavigationRequested(open)
  }, [navigate, router, settingsLoaded])
}
