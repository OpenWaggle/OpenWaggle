import { defaultParseSearch, defaultStringifySearch } from '@tanstack/react-router'
import { isPopOutWindow } from '@/shared/lib/window-role'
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

/**
 * The URL a hash location was read from, without the page's own query. TanStack's hash history
 * appends `window.location.search` to the hash's path and query when it reads the URL (at start, on
 * a hash change, on Back), so `#/sessions/a?panel=diff` on a page loaded with `?window=pop-out`
 * reads as `/sessions/a?panel=diff?window=pop-out`. The page's query names the page (a Session
 * pop-out, the automation id under QA), never the route; a location the router builds itself
 * never has it.
 */
export function withoutPageQuery(url: URL, pageSearch: string) {
  if (pageSearch === '' || pageSearch === '?' || !url.search.endsWith(pageSearch)) return url
  url.search = url.search.slice(0, url.search.length - pageSearch.length)
  return url
}

/**
 * The router's rewrites. Input: a hash location loses the page's query (`withoutPageQuery`); with
 * browser history the page's query is the route's, and `pageSearch` is empty. Output: a Session
 * switch shows the target Session's own panel (ADR 0043). A Session pop-out remembers no panels:
 * it shows none, and a location it sends to the main window must carry only what was asked, for
 * the main window to add its own memory (`docs/specs/session-pop-out.md`).
 */
export function sessionSwitchRewrite(
  currentLocation: () => RouterLocation,
  pageSearch: () => string = () => '',
) {
  return {
    input: ({ url }: { readonly url: URL }) => withoutPageQuery(url, pageSearch()),
    output: ({ url }: { readonly url: URL }) =>
      rewriteSessionSwitchPanel(url, {
        currentLocation,
        memoryOf: (sessionId) =>
          isPopOutWindow() ? undefined : useRightPanelRailStore.getState().sessions[sessionId],
        parseSearch: defaultParseSearch,
        stringifySearch: (search) => defaultStringifySearch({ ...search }),
      }),
  }
}
