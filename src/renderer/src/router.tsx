import {
  createBrowserHistory,
  createHashHistory,
  createRouter,
  defaultParseSearch,
  defaultStringifySearch,
} from '@tanstack/react-router'
import { setupRouterSsrQueryIntegration } from '@tanstack/react-router-ssr-query'
import { useSyncExternalStore } from 'react'
import { env } from '@/env'
import { rendererQueryClient } from '@/queries/query-client'
import { createRendererLogger } from '@/shared/lib/logger'
import { useRightPanelRailStore } from '@/shell/right-panel/right-panel-rail-store'
import { rewriteSessionSwitchPanel } from '@/shell/right-panel/session-switch-panel'
import { routeTree } from './routeTree.gen'

const DISABLE_ROUTER_PRELOAD_CACHE_MS = 0
const history = env.isElectron ? createHashHistory() : createBrowserHistory()
/**
 * Routes are hash paths, so the router resolves them against a fixed http origin. A rewrite makes
 * the router compare each URL's origin with this one, and the packaged renderer's own scheme is not
 * http(s): left to `window.origin`, every packaged location would read as external.
 */
const ROUTER_ORIGIN = 'http://localhost'
/** Set once the router exists; the rewrite reads it only while a navigation is built. */
let currentRouterLocation: () => { readonly pathname: string; readonly search: object } = () => ({
  pathname: '/',
  search: {},
})

export const router = createRouter({
  routeTree,
  history,
  origin: ROUTER_ORIGIN,
  rewrite: {
    output: ({ url }) =>
      rewriteSessionSwitchPanel(url, {
        currentLocation: () => currentRouterLocation(),
        memoryOf: (sessionId) => useRightPanelRailStore.getState().sessions[sessionId],
        parseSearch: defaultParseSearch,
        stringifySearch: (search) => defaultStringifySearch({ ...search }),
      }),
  },
  context: {
    queryClient: rendererQueryClient,
  },
  defaultPreloadStaleTime: DISABLE_ROUTER_PRELOAD_CACHE_MS,
})
currentRouterLocation = () => router.latestLocation

const logger = createRendererLogger('router')
let initialRouteLoad: Promise<void> | null = null
let initialRouteLoadSettled = false
const initialRouteLoadListeners = new Set<() => void>()

/**
 * Matches the launch location and loads its lazy route chunks before `RouterProvider` mounts.
 *
 * Called from the renderer entry, so the route chunk download overlaps entry evaluation and the
 * settings read instead of starting after it. When the load has settled by the time
 * `RouterProvider` mounts, the first route render does not suspend: React commits no route
 * fallback and so never holds the chat behind its 300 ms Suspense fallback throttle
 * (renderer-load B1). The returned promise settles once; repeated calls share it.
 */
export function startInitialRouteLoad() {
  initialRouteLoad ??= router
    .load()
    .catch((error: unknown) => {
      // RouterProvider loads the location again on mount and renders its error state.
      logger.warn('Initial route preload failed', { error })
    })
    .finally(() => {
      initialRouteLoadSettled = true
      for (const listener of initialRouteLoadListeners) listener()
    })
  return initialRouteLoad
}

function subscribeToInitialRouteLoad(listener: () => void) {
  void startInitialRouteLoad()
  initialRouteLoadListeners.add(listener)
  return () => {
    initialRouteLoadListeners.delete(listener)
  }
}

function readInitialRouteLoadSettled() {
  return initialRouteLoadSettled
}

/**
 * Whether the launch route load has settled, so the boot gate can mount `RouterProvider` without
 * a suspended first route render. Starts the load if the entry has not.
 */
export function useInitialRouteLoadSettled() {
  return useSyncExternalStore(subscribeToInitialRouteLoad, readInitialRouteLoadSettled)
}

setupRouterSsrQueryIntegration({
  router,
  queryClient: rendererQueryClient,
})

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}
