import { SessionId } from '@shared/types/brand'
import type { WindowRole } from '@shared/window-role-argument'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router'
import { act, render, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { routeTree } from '../../routeTree.gen'

/*
 * A pop-out whose chunks fail to load shows the router's error state, not a blank window for good,
 * and the next navigation loads them again.
 */
const POPPED_OUT = SessionId('popped-out')

const boot = vi.hoisted(() => ({ failures: 1, calls: 0 }))

vi.mock('../-pop-out-boot', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../-pop-out-boot')>()
  return {
    ...actual,
    bootPopOutWindow: async (...args: Parameters<typeof actual.bootPopOutWindow>) => {
      boot.calls += 1
      if (boot.calls <= boot.failures) throw new Error('Failed to fetch a pop-out chunk')
      return actual.bootPopOutWindow(...args)
    },
  }
})

vi.mock('@/shared/lib/window-role', () => {
  const role: WindowRole = { kind: 'pop-out', sessionId: SessionId('popped-out') }
  return {
    windowRole: () => role,
    popOutSessionId: () => role.sessionId,
    isPopOutWindow: () => true,
  }
})

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    readSessionPopOutDrafts: async () => null,
    syncSessionPopOutDrafts: async () => undefined,
    onSessionPopOutDraftsRequested: () => () => undefined,
    closeSessionPopOut: async () => ({ sessionId: null }),
    getSessionDetail: async () => null,
    getSessionWorkspace: async () => null,
    listSessionCatalogPage: async () => ({ sessions: [] }),
    listPinnedSessions: async () => [],
    listSessionsByIds: async () => [],
    listActiveRuns: async () => [],
  }),
}))

it('shows the error state when its chunks fail to load, then loads them on the next try', async () => {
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

  await waitFor(() => expect(view.container.textContent).toContain('Something went wrong'))
  expect(view.container.querySelector('[data-qa="pop-out-shell"]')).toBeNull()

  await act(() => router.invalidate())

  await waitFor(() =>
    expect(view.container.querySelector('[data-qa="pop-out-shell"]')).not.toBeNull(),
  )
  expect(boot.calls).toBe(2)
})
