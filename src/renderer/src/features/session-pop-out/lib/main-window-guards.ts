import { SessionId } from '@shared/types/brand'
import { redirect } from '@tanstack/react-router'
import { installSessionSelectionGuard } from '@/features/chat/state'
import { api } from '@/shared/lib/ipc'
import { createRendererLogger } from '@/shared/lib/logger'
import { sessionIdOfPath } from '@/shared/lib/session-route-path'
import { useUIStore } from '@/shell/ui-store'
import {
  applySessionPopOutState,
  loadSessionPopOutState,
  poppedOutSessionId,
  useSessionPopOutStore,
} from '../state/session-pop-out-store'
import { receiveReturnedSessionDrafts } from './session-drafts'

/**
 * The main window's two return guards (`docs/specs/session-pop-out.md`, "Popping out, returning
 * and closing", flow 3). Opening the popped-out Session in the main window takes it back from its
 * pop-out first, so one Session never has two composers.
 */

const logger = createRendererLogger('session-pop-out')

/**
 * Keeps the popped-out Session out of the main window's chat store. A sidebar row click, a Session
 * link and the command palette select a Session before they navigate, and the chat would render it
 * at once while the pop-out is still open. The store refuses that selection at its entry, so the
 * main window keeps showing what it showed until the route guard has taken the Session back and
 * the route selects it.
 */
export function installMainWindowStoreGuard() {
  return installSessionSelectionGuard({
    allowsSession: (sessionId) => sessionId !== poppedOutSessionId(),
    allowsDraft: true,
  })
}

async function takeBack(sessionId: SessionId) {
  try {
    const state = await api.takeBackSessionPopOut({ sessionId })
    applySessionPopOutState(state)
    if (state.sessionId !== sessionId) {
      // The Session's composer opens with the drafts its pop-out gave back.
      await receiveReturnedSessionDrafts()
      return
    }
  } catch (error) {
    logger.warn('Could not take the Session back from its pop-out', { error: String(error) })
  }
  // Still popped out: the main window must not show it beside its pop-out.
  useUIStore.getState().showToast('Could not bring this session back from its window.', 'error')
  redirect({ to: '/', replace: true, throw: true })
}

function takeBackIfPoppedOut(sessionId: SessionId) {
  return poppedOutSessionId() === sessionId ? takeBack(sessionId) : undefined
}

/**
 * The main window's root `beforeLoad`: a route to the popped-out Session waits until its pop-out
 * has closed. Every other route goes on at once. The previous screen stays while it waits.
 */
export function guardMainWindowNavigation(input: {
  readonly location: { readonly pathname: string }
  readonly preload: boolean
}) {
  if (input.preload) return undefined
  const routed = sessionIdOfPath(input.location.pathname)
  if (routed === null) return undefined
  const sessionId = SessionId(routed)
  if (!useSessionPopOutStore.getState().known) {
    return loadSessionPopOutState().then(() => takeBackIfPoppedOut(sessionId))
  }
  return takeBackIfPoppedOut(sessionId)
}
