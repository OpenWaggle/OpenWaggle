import { isReturnedDraftsPastBoundsRefusal } from '@shared/domain/session-pop-out-refusals'
import type { SessionId } from '@shared/types/brand'
import { useRouter } from '@tanstack/react-router'
import { useChatStore } from '@/features/chat/state'
import { api } from '@/shared/lib/ipc'
import { createRendererLogger } from '@/shared/lib/logger'
import { sessionIdOfPath } from '@/shared/lib/session-route-path'
import { useUIStore } from '@/shell/ui-store'
import {
  popOutWithDrafts,
  receiveReturnedSessionDrafts,
  unnamedFiledReturnOf,
} from '../lib/session-drafts'
import { applySessionPopOutState, poppedOutSessionId } from '../state/session-pop-out-store'

const logger = createRendererLogger('session-pop-out')

/** The branch and node the main window shows, so the pop-out opens where it was. */
function shownTreePosition(search: object) {
  const branchId: unknown = Reflect.get(search, 'branch')
  const nodeId: unknown = Reflect.get(search, 'node')
  return {
    ...(typeof branchId === 'string' && branchId !== '' ? { branchId } : {}),
    ...(typeof nodeId === 'string' && nodeId !== '' ? { nodeId } : {}),
  }
}

/**
 * Pops the Session out with the drafts this window gives up. A Session that already is only has
 * its window brought forward, and this window gives nothing up: its pop-out owns its drafts, and
 * the controller would drop any it was sent.
 */
function openPopOut(sessionId: SessionId, position: { branchId?: string; nodeId?: string }) {
  if (poppedOutSessionId() === sessionId) return api.openSessionPopOut({ sessionId })
  return popOutWithDrafts(sessionId, (drafts) => {
    const filedReturnId = unnamedFiledReturnOf(sessionId)
    return api.openSessionPopOut({
      sessionId,
      ...position,
      ...(drafts === undefined ? {} : { drafts }),
      ...(filedReturnId === undefined ? {} : { filedReturnId }),
    })
  })
}

/**
 * Tells the user a Pop out failed. Refused because this window's drafts, joined with ones an
 * earlier pop-out gave back that it has not filed, are too large to move, it says what to do and
 * files those now: they join this window's own, where the user can send or shorten them.
 */
function showPopOutFailure(error: unknown) {
  const { showToast } = useUIStore.getState()
  if (!isReturnedDraftsPastBoundsRefusal(error)) {
    showToast('Could not pop out this session.', 'error')
    return
  }
  showToast(
    "This session's drafts are too large to move together. Send or shorten a draft, then pop out again.",
    'error',
  )
  void receiveReturnedSessionDrafts()
}

/**
 * Pop out, from the main window (`docs/specs/session-pop-out.md`): the Session's chat moves into
 * its own window with its drafts. A main window that was showing it goes to the home screen with
 * no Session open and no draft, as at launch (decision 19).
 */
export function usePopOutSession() {
  const router = useRouter()
  return async (sessionId: SessionId) => {
    const location = router.state.location
    const showing = sessionIdOfPath(location.pathname) === sessionId
    try {
      applySessionPopOutState(
        await openPopOut(sessionId, showing ? shownTreePosition(location.search) : {}),
      )
    } catch (error) {
      logger.warn('Could not pop the Session out', { error: String(error) })
      showPopOutFailure(error)
      return
    }
    // Read again: the reader may have opened another Session while it opened.
    const stillShowing = sessionIdOfPath(router.state.location.pathname) === sessionId
    if (!stillShowing && useChatStore.getState().activeSessionId !== sessionId) return
    useChatStore.getState().setActiveSession(null)
    await router.navigate({ to: '/' })
  }
}
