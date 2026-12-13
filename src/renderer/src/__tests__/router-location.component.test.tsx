import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router'
import { waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { useRightPanelRailStore } from '@/shell/right-panel/right-panel-rail-store'
import { ROUTER_ORIGIN, routerCurrentLocation, sessionSwitchRewrite } from '../router-location'

const rootRoute = createRootRoute()
const sessionRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/sessions/$sessionId',
  validateSearch: (search: { readonly panel?: unknown }) => ({ panel: search.panel }),
})
const routeTree = rootRoute.addChildren([sessionRoute])

/** A router wired like the app's, whose commits wait on a blocker so a navigation stays pending. */
async function pendingCommitRouter(initialEntry: string) {
  const history = createMemoryHistory({ initialEntries: [initialEntry] })
  history.block({ blockerFn: () => Promise.resolve(false) })
  const holder: { current: () => { readonly pathname: string; readonly search: object } } = {
    current: () => ({ pathname: '/', search: {} }),
  }
  const router = createRouter({
    routeTree,
    history,
    origin: ROUTER_ORIGIN,
    rewrite: sessionSwitchRewrite(() => holder.current()),
  })
  holder.current = () => routerCurrentLocation(router)
  await router.load()
  return { history, router }
}

describe('routerCurrentLocation', () => {
  afterEach(() => {
    useRightPanelRailStore.setState({ sessions: {} })
  })

  // #547: the rewrite read `latestLocation`, which lags a pending navigation.
  it('compares a navigation fired while another is pending with the pending location', async () => {
    useRightPanelRailStore.setState({
      sessions: {
        gamma: { surface: 'session-tree', open: true, lastFilePath: null, terminal: false },
      },
    })
    const { history, router } = await pendingCommitRouter('/sessions/alpha?panel=hive')

    // Beta names its own panel; gamma's navigation carries it, so gamma shows its own memory.
    void router.navigate({
      to: '/sessions/$sessionId',
      params: { sessionId: 'beta' },
      search: { panel: 'diff' },
    })
    void router.navigate({
      to: '/sessions/$sessionId',
      params: { sessionId: 'gamma' },
      search: (previous) => previous,
    })

    await waitFor(() => expect(history.location.pathname).toBe('/sessions/gamma'))
    expect(history.location.search).toBe('?panel=session-tree')
  })
})
