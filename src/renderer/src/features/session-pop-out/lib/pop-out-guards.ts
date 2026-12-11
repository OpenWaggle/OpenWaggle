import type { SessionId } from '@shared/types/brand'
import type { MainWindowNavigationRequest, SessionOpenReveal } from '@shared/types/session-pop-out'
import { installSessionSelectionGuard } from '@/features/chat/state'
import { useDiffScopeStore } from '@/features/diff-panel'
import { useSessionStore } from '@/features/sessions/state'
import { api } from '@/shared/lib/ipc'
import { createRendererLogger } from '@/shared/lib/logger'
import { popOutSessionId } from '@/shared/lib/window-role'
import { useUIStore } from '@/shell/ui-store'
import { type GuardedLocation, popOutNavigationDecision } from './pop-out-navigation'

/**
 * The Session pop-out's two guards (`docs/specs/session-pop-out.md`, "Renderer: the pop-out"). The
 * renderer has dozens of navigation targets; instead of teaching each one about the pop-out, the
 * pop-out keeps its chat store and its route on its own Session.
 */

const logger = createRendererLogger('session-pop-out')

/**
 * "Open diff" on a turn picks the turn and file in this window's diff scope and opens the diff
 * panel (`useTurnReveal`). The main window has its own scope, so the turn goes with the Session.
 */
function turnDiffReveal(sessionId: SessionId, search: string) {
  if (new URLSearchParams(search).get('panel') !== 'diff') return undefined
  const selection = useDiffScopeStore.getState().byThreadKey[String(sessionId)]
  if (selection?.kind !== 'turn') return undefined
  const reveal: SessionOpenReveal = {
    kind: 'turn-diff',
    turnId: selection.turnId,
    filePath: selection.filePath,
  }
  return reveal
}

/**
 * Return to app, or a click the pop-out cannot show: the main window opens the Session with the
 * route query `search` (its branch, node and any panel), then shows `reveal`, what a control the
 * pop-out cannot show asked for.
 */
export function returnPoppedOutSession(
  sessionId: SessionId,
  search: string,
  reveal: SessionOpenReveal | undefined = turnDiffReveal(sessionId, search),
) {
  // A second click while the first is on its way is the same Return.
  returning ??= sendReturn(sessionId, search, reveal).finally(() => {
    returning = null
  })
  return returning
}

/** The Return on its way, until the main process answered it. */
let returning: Promise<void> | null = null

async function sendReturn(
  sessionId: SessionId,
  search: string,
  reveal: SessionOpenReveal | undefined,
) {
  const draftBranch = useSessionStore.getState().draftBranch
  try {
    await api.returnSessionPopOut({
      sessionId,
      search,
      ...(reveal === undefined ? {} : { reveal }),
      // The main window opens the draft branch this window is on.
      ...(draftBranch?.sessionId === sessionId
        ? { draftBranchSourceNodeId: String(draftBranch.sourceNodeId) }
        : {}),
    })
  } catch (error) {
    logger.warn('Could not return the Session to the main window', { error: String(error) })
    useUIStore.getState().showToast('Could not return this session to the app.', 'error')
  }
}

/**
 * The pop-out's Session is gone, deleted here or elsewhere: the pop-out closes and no window moves,
 * where the main window would go home (`useChatRouteEffects`). The controller decides where its
 * drafts go: with the Session the user deleted, else to the main window's New session.
 */
export function closeGoneSessionPopOut() {
  const sessionId = popOutSessionId()
  if (sessionId === null) return
  void api.closeSessionPopOut({ sessionId, reason: 'session-gone' }).catch((error: unknown) => {
    logger.warn('Could not close the pop-out of a missing Session', { error: String(error) })
  })
}

/** The main window acts on `request`; the pop-out stays as it is. */
function openInMainWindow(request: MainWindowNavigationRequest) {
  void api.openInMainWindow(request).catch((error: unknown) => {
    logger.warn('Could not open a location in the main window', { error: String(error) })
    useUIStore.getState().showToast('Could not open that in the app window.', 'error')
  })
}

/**
 * Keeps the pop-out's chat store on its own Session. Several call sites ("Fork from here" among
 * them) select a Session before they navigate, and the route guard sees only the navigation; the
 * store refuses any other Session and any new session draft at its entry, before anything renders
 * or reads the other Session. A fork, a clone or a project chosen here goes to the main window as
 * a request (`handOff`), with the fork's text, and this window's composer and saved open project
 * are left as they were.
 */
export function installPopOutStoreGuard(sessionId: SessionId) {
  return installSessionSelectionGuard({
    allowsSession: (selected) => selected === sessionId,
    allowsDraft: false,
    handOff: (request) =>
      openInMainWindow(
        request.kind === 'open-session'
          ? {
              kind: 'open-session',
              sessionId: request.sessionId,
              search: '',
              ...(request.draftText === undefined ? {} : { draftText: request.draftText }),
            }
          : request,
      ),
  })
}

import type { PopOutPosition } from './pop-out-redirect'

function shownPositionOf(search: object) {
  const branch: unknown = Reflect.get(search, 'branch')
  const node: unknown = Reflect.get(search, 'node')
  const position: PopOutPosition = {
    ...(typeof branch === 'string' ? { branch } : {}),
    ...(typeof node === 'string' ? { node } : {}),
  }
  return position
}

/**
 * The pop-out's route guard. It stays on its own Session; every other location is cancelled in the
 * same task, so the router never paints it, and goes to the main window: the pop-out's Session
 * with it for a location the pop-out cannot show, or the pop-out stays for anything else. It
 * answers where a cancelled navigation goes back to, which the root's `beforeLoad` redirects to
 * (`cancelPopOutNavigation`), or `undefined` to let the navigation go on.
 */
export function createPopOutRouteGuard(sessionId: SessionId) {
  /** Where the pop-out shows its Session; a cancelled navigation goes back to it. */
  let shown: PopOutPosition | null = null
  return (input: { readonly location: GuardedLocation; readonly preload: boolean }) => {
    // A preload only fetches a route's code and data; nothing is shown or sent anywhere.
    if (input.preload) return undefined
    const decision = popOutNavigationDecision(input.location, sessionId)
    if (decision.kind === 'stay') {
      shown = shownPositionOf(input.location.search)
      return undefined
    }
    // A page that starts somewhere else (a hand-edited reload) only goes to its own Session.
    if (shown !== null) {
      if (decision.kind === 'return') void returnPoppedOutSession(sessionId, decision.search)
      else openInMainWindow(decision.request)
    }
    return shown ?? {}
  }
}
