import { SessionId } from '@shared/types/brand'
import type { WindowRole } from '@shared/window-role-argument'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router'
import { act, render, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { routeTree } from '../../routeTree.gen'

/*
 * The real route tree in a Session pop-out. Its root guards with the pop-out's guard and renders
 * the pop-out's page, not the routed view, and a Session that is gone closes the pop-out through
 * the real chat route effects.
 */
const POPPED_OUT = SessionId('popped-out')

const mocks = vi.hoisted(() => ({
  closeSessionPopOut: vi.fn(async () => ({ sessionId: null })),
  openInMainWindow: vi.fn(async () => undefined),
  readSessionPopOutDrafts: vi.fn(async () => null),
}))

vi.mock('@/shared/lib/window-role', () => {
  const role: WindowRole = { kind: 'pop-out', sessionId: SessionId('popped-out') }
  return {
    windowRole: () => role,
    popOutSessionId: () => role.sessionId,
    isPopOutWindow: () => true,
  }
})

// The routed view, which a pop-out's root must not render: it shows only its own page.
vi.mock('../-chat-route-views', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ChatSessionRouteView: () => <div data-qa="routed-session-view" />,
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    ...mocks,
    syncSessionPopOutDrafts: async () => undefined,
    onSessionPopOutDraftsRequested: () => () => undefined,
    // The Session is gone: deleted while it was popped out.
    getSessionDetail: async () => null,
    getSessionWorkspace: async () => null,
    listSessionCatalogPage: async () => ({ sessions: [] }),
    listPinnedSessions: async () => [],
    listSessionsByIds: async () => [],
    listActiveRuns: async () => [],
  }),
}))

it('guards and renders as a pop-out, and closes it when its Session is gone', async () => {
  const queryClient = new QueryClient()
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [`/sessions/${POPPED_OUT}`] }),
    context: { queryClient },
    // jsdom has no window.scrollTo; a router that never restores scroll does not call it.
    scrollRestoration: () => false,
  })

  const view = render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )

  await waitFor(() =>
    expect(view.container.querySelector('[data-qa="pop-out-shell"]')).not.toBeNull(),
  )
  expect(view.container.querySelector('[data-qa="pop-out-header"]')).not.toBeNull()
  // A pop-out root that rendered `<Outlet />` would show the routed view too.
  expect(view.container.querySelector('[data-qa="routed-session-view"]')).toBeNull()
  await waitFor(() =>
    expect(mocks.closeSessionPopOut).toHaveBeenCalledExactlyOnceWith({
      sessionId: POPPED_OUT,
      reason: 'session-gone',
    }),
  )
  expect(mocks.readSessionPopOutDrafts).toHaveBeenCalledExactlyOnceWith({ sessionId: POPPED_OUT })

  await act(() => router.navigate({ to: '/settings/$tab', params: { tab: 'general' } }))

  expect(mocks.openInMainWindow).toHaveBeenCalledExactlyOnceWith({
    kind: 'location',
    href: '/settings/general',
  })
  expect(router.state.location.pathname).toBe(`/sessions/${POPPED_OUT}`)
})
