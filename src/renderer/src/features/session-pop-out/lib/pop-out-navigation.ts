import { SessionId } from '@shared/types/brand'
import type { MainWindowNavigationRequest } from '@shared/types/session-pop-out'
import { sessionIdOfPath } from '@/shared/lib/session-route-path'

/** A location the router is about to load, as its `beforeLoad` receives it. */
export interface GuardedLocation {
  readonly pathname: string
  /** The parsed search; a key whose value is `undefined` is not in the URL. */
  readonly search: object
  /** The search as the router writes it: empty, or `?` and the query. */
  readonly searchStr: string
  /** The path, search and hash the router would show: an app route, never a full URL. */
  readonly href: string
}

/**
 * What the pop-out does with a navigation (`docs/specs/session-pop-out.md`, "Renderer: the
 * pop-out"): it stays for its own Session at a branch or node; it gives its Session back with the
 * location open for a panel, a diff, a file or a resource it cannot show (decision 7); and it
 * sends anything else, another Session, Settings, a Sidebar page, the home screen or a new
 * session, to the main window and stays.
 */
export type PopOutNavigationDecision =
  | { readonly kind: 'stay' }
  | { readonly kind: 'return'; readonly search: string }
  | { readonly kind: 'main-window'; readonly request: MainWindowNavigationRequest }

/** The search keys the pop-out shows itself: where in the Session tree it is. */
const POP_OUT_SEARCH_KEYS: ReadonlySet<string> = new Set(['branch', 'node'])
/** `/sessions/<id>` and nothing below it; sub-paths are no route the pop-out shows. */
const SESSION_ROUTE_PATH = /^\/sessions\/[^/]+$/u

function searchKeysInUrl(search: object) {
  return Object.entries(search)
    .filter(([, value]) => value !== undefined)
    .map(([key]) => key)
}

/**
 * What the main window is asked to do with a location: open the Session it names with its query,
 * or go to any other location.
 */
function mainWindowRequest(location: GuardedLocation) {
  const routed = SESSION_ROUTE_PATH.test(location.pathname)
    ? sessionIdOfPath(location.pathname)
    : null
  const request: MainWindowNavigationRequest =
    routed === null
      ? { kind: 'location', href: location.href }
      : { kind: 'open-session', sessionId: SessionId(routed), search: location.searchStr }
  return request
}

/**
 * Decides synchronously: the router already shows the new location as pending when its
 * `beforeLoad` runs, so the pop-out must cancel in the same task or paint the other location.
 */
export function popOutNavigationDecision(location: GuardedLocation, sessionId: SessionId) {
  const ownSession =
    SESSION_ROUTE_PATH.test(location.pathname) && sessionIdOfPath(location.pathname) === sessionId
  const showsMore = searchKeysInUrl(location.search).some((key) => !POP_OUT_SEARCH_KEYS.has(key))
  const decision: PopOutNavigationDecision = !ownSession
    ? { kind: 'main-window', request: mainWindowRequest(location) }
    : showsMore
      ? { kind: 'return', search: location.searchStr }
      : { kind: 'stay' }
  return decision
}
