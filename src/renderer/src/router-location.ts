import { defaultParseSearch, defaultStringifySearch } from '@tanstack/react-router'
import { useRightPanelRailStore } from '@/shell/right-panel/right-panel-rail-store'
import { rewriteSessionSwitchPanel } from '@/shell/right-panel/session-switch-panel'

/**
 * Routes are hash paths, so the router resolves them against a fixed http origin. A rewrite makes
 * the router compare each URL's origin with this one, and the packaged renderer's own scheme is not
 * http(s): left to `window.origin`, every packaged location would read as external.
 */
export const ROUTER_ORIGIN = 'http://localhost'

interface RouterLocation {
  readonly pathname: string
  readonly search: object
}

/** The router fields a navigation is built from (TanStack Router's `RouterCore`). */
interface RouterLocations {
  readonly _pendingLocation?: RouterLocation
  readonly latestLocation: RouterLocation
}

/**
 * The location a navigation being built starts from, as the router's own `buildLocation` reads
 * it: the pending one while a navigation is pending, else the latest. This matters for a second
 * navigation fired in the same task as the first, before the router clears the pending location
 * in a microtask: the latest location still lags, so it compared its carried panel with the wrong
 * search.
 * `_pendingLocation` is a TanStack Router internal; re-check it on a router upgrade
 * (`router-location.component.test.tsx` fails if it moves).
 */
export function routerCurrentLocation(router: RouterLocations) {
  return router._pendingLocation ?? router.latestLocation
}

/** The router's output rewrite: a Session switch shows the target Session's own panel (ADR 0043). */
export function sessionSwitchRewrite(currentLocation: () => RouterLocation) {
  return {
    output: ({ url }: { readonly url: URL }) =>
      rewriteSessionSwitchPanel(url, {
        currentLocation,
        memoryOf: (sessionId) => useRightPanelRailStore.getState().sessions[sessionId],
        parseSearch: defaultParseSearch,
        stringifySearch: (search) => defaultStringifySearch({ ...search }),
      }),
  }
}
