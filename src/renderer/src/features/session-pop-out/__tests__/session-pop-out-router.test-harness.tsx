import { SessionId } from '@shared/types/brand'
import type { ReturnedSessionDrafts, SessionPopOutState } from '@shared/types/session-pop-out'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  type AnyRouter,
  createRouter,
  Outlet,
  RouterProvider,
  retainSearchParams,
  useParams,
} from '@tanstack/react-router'
import { type RenderResult, render } from '@testing-library/react'
import { type ReactNode, useEffect } from 'react'
import { vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { useUIStore } from '@/shell/ui-store'
import type { GuardedLocation } from '../lib/pop-out-navigation'
import { useSessionPopOutStore } from '../state/session-pop-out-store'
import { ROUTE_PANEL_SEARCH_KEYS } from '@/shared/lib/session-switch-panel'

/**
 * A real memory router around the parts of a window that could show a Session: the chat store's
 * Session, rendered as its composer, and the routed Session. The route component selects its
 * Session the way the chat route's effects do once a route lands.
 */

export const POPPED_OUT = SessionId('popped-out')
export const OTHER = SessionId('other')

export function sessionDetail(id: SessionId) {
  return {
    id,
    title: `Title of ${id}`,
    projectPath: null,
    messages: [],
    createdAt: 1,
    updatedAt: 1,
  }
}

export function popOutApiMocks() {
  const changeListeners = new Set<(state: SessionPopOutState) => void>()
  return {
    changeListeners,
    getSessionPopOutState: vi.fn<() => Promise<SessionPopOutState>>(async () => ({
      sessionId: null,
    })),
    onSessionPopOutChanged: vi.fn((listener: (state: SessionPopOutState) => void) => {
      changeListeners.add(listener)
      return () => changeListeners.delete(listener)
    }),
    takeBackSessionPopOut: vi.fn<() => Promise<SessionPopOutState>>(async () => ({
      sessionId: null,
    })),
    openSessionPopOut: vi.fn<() => Promise<SessionPopOutState>>(async () => ({
      sessionId: POPPED_OUT,
    })),
    returnSessionPopOut: vi.fn<() => Promise<SessionPopOutState>>(async () => ({
      sessionId: null,
    })),
    openInMainWindow: vi.fn(async () => undefined),
    takeReturnedSessionDrafts: vi.fn<() => Promise<readonly ReturnedSessionDrafts[]>>(
      async () => [],
    ),
    onSessionPopOutDraftsReturned: vi.fn(() => () => undefined),
    getSessionDetail: vi.fn(async (id: SessionId) => sessionDetail(id)),
    listSessionCatalogPage: vi.fn(async () => ({ sessions: [] })),
    listPinnedSessions: vi.fn(async () => []),
    listSessionsByIds: vi.fn(async () => []),
  }
}

/**
 * A window as it starts: nothing selected, both Sessions read, no toast, and `poppedOut` as the
 * main process announced it. The modules load once per file, so each test resets their state.
 */
export function resetWindowState(poppedOut: SessionId | null) {
  useChatStore.setState({ activeSessionId: null, activeSession: null, draftSession: null })
  useChatStore.getState().upsertSession(sessionDetail(POPPED_OUT))
  useChatStore.getState().upsertSession(sessionDetail(OTHER))
  useUIStore.setState({ toastMessage: null, toastData: null })
  useSessionPopOutStore.setState({ poppedOutSessionId: poppedOut, known: true })
}

/** The composer of the Session the chat store shows, as the chat panel renders it. */
export function StoreComposer() {
  const active = useChatStore((state) => state.activeSessionId)
  return active === null ? <p>Home</p> : <textarea aria-label={`Composer for ${active}`} />
}

function RoutedSession() {
  const { sessionId } = useParams({ from: '/sessions/$sessionId' })
  useEffect(() => {
    useChatStore.getState().setActiveSession(SessionId(sessionId))
  }, [sessionId])
  return <p data-qa="routed-session">{`Routed to ${sessionId}`}</p>
}

/** Every element text and label the window ever committed, in order. */
export function recordCommits(container: HTMLElement) {
  const seen: string[] = []
  const note = (node: Node) => {
    if (!(node instanceof HTMLElement)) return
    for (const element of [node, ...node.querySelectorAll('*')]) {
      seen.push(element.getAttribute('aria-label') ?? element.textContent ?? '')
    }
  }
  note(container)
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) note(node)
      if (record.type === 'characterData') seen.push(record.target.textContent ?? '')
    }
  })
  observer.observe(container, { childList: true, subtree: true, characterData: true })
  return { seen, stop: () => observer.disconnect() }
}

interface WindowRouterInput {
  readonly initialPath: string
  readonly beforeLoad: (input: {
    readonly location: GuardedLocation
    readonly preload: boolean
  }) => unknown
  readonly shell: (outlet: ReactNode) => ReactNode
}

/** An interface, so declarations name it instead of spelling out Testing Library's queries. */
export interface WindowRouterRenderResult extends RenderResult {
  readonly router: AnyRouter
}

export async function renderWindowRouter(input: WindowRouterInput) {
  const root = createRootRoute({
    beforeLoad: ({ location, preload }) => input.beforeLoad({ location, preload }),
    component: () => input.shell(<Outlet />),
  })
  const routeTree = root.addChildren([
    createRoute({ getParentRoute: () => root, path: '/', component: () => null }),
    createRoute({
      getParentRoute: () => root,
      path: '/sessions/$sessionId',
      // As the app's Session route: a navigation within a Session keeps its panel.
      search: { middlewares: [retainSearchParams([...ROUTE_PANEL_SEARCH_KEYS])] },
      component: RoutedSession,
    }),
    createRoute({ getParentRoute: () => root, path: '/settings/$tab', component: () => null }),
  ])
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [input.initialPath] }),
    scrollRestoration: () => false,
  })
  await router.load()
  const view = render(<RouterProvider router={router} />)
  const result: WindowRouterRenderResult = { ...view, router }
  return result
}
