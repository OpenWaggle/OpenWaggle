import { SessionId } from '@shared/types/brand'
import type { WindowRole } from '@shared/window-role-argument'
import { QueryClient } from '@tanstack/react-query'
import { createMemoryHistory, createRouter } from '@tanstack/react-router'
import { expect, it, vi } from 'vitest'
import { useSessionPopOutStore } from '@/features/session-pop-out/state'
import { routeTree } from '../../routeTree.gen'

/*
 * The real route tree in the main window. Its root guards with the main window's guard: a route to
 * the popped-out Session takes it back first, and nothing it opens is sent anywhere else.
 */
const POPPED_OUT = SessionId('popped-out')

const mocks = vi.hoisted(() => ({
  takeBackSessionPopOut: vi.fn(async () => ({ sessionId: null })),
  takeReturnedSessionDrafts: vi.fn(async () => []),
  openInMainWindow: vi.fn(async () => undefined),
}))

vi.mock('@/shared/lib/window-role', () => {
  const role: WindowRole = { kind: 'main' }
  return { windowRole: () => role, popOutSessionId: () => null, isPopOutWindow: () => false }
})

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(mocks),
}))

it('guards as the main window: a route to the popped-out Session takes it back first', async () => {
  useSessionPopOutStore.setState({ poppedOutSessionId: POPPED_OUT, known: true })
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: ['/settings/general'] }),
    context: { queryClient: new QueryClient() },
  })
  await router.load()
  expect(router.state.location.pathname).toBe('/settings/general')
  expect(mocks.openInMainWindow).not.toHaveBeenCalled()

  await router.navigate({ to: '/sessions/$sessionId', params: { sessionId: POPPED_OUT } })

  expect(mocks.takeBackSessionPopOut).toHaveBeenCalledExactlyOnceWith({ sessionId: POPPED_OUT })
  // The drafts its pop-out gave back are filed before the route loads.
  expect(mocks.takeReturnedSessionDrafts).toHaveBeenCalled()
  expect(router.state.location.pathname).toBe(`/sessions/${POPPED_OUT}`)
  expect(mocks.openInMainWindow).not.toHaveBeenCalled()
})
