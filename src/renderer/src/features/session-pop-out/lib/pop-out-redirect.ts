import type { SessionId } from '@shared/types/brand'
import { redirect } from '@tanstack/react-router'
import { ROUTE_PANEL_SEARCH_KEYS } from '@/shared/lib/session-switch-panel'

/** Where in its Session's tree the pop-out is: all a location it shows can name. */
export interface PopOutPosition {
  readonly branch?: string
  readonly node?: string
}

/** Every panel key, cleared: the Session route would keep each one a redirect leaves out. */
const NO_PANEL = Object.fromEntries(ROUTE_PANEL_SEARCH_KEYS.map((key) => [key, undefined]))

/**
 * Cancels a navigation the pop-out's route guard refused: back to its own Session where it was.
 * The search is explicit because the Session route keeps its panel keys across a navigation within
 * the Session (`retainSearchParams`). A redirect by href from `?panel=diff` back to the Session
 * kept the panel, landed on the same location again, and looped until the router's limit of 20
 * redirects committed the panel location.
 *
 * The root route runs it, not the guard: the guard is in the pop-out's own chunks, and the modules
 * here are already in the main window's first load, which a chunk of the pop-out's sharing them
 * would split into a chunk of their own (`docs/specs/session-pop-out.md`, Performance).
 */
export function cancelPopOutNavigation(sessionId: SessionId, position: PopOutPosition) {
  redirect({
    to: '/sessions/$sessionId',
    params: { sessionId },
    search: { ...NO_PANEL, ...position },
    replace: true,
    throw: true,
  })
}
