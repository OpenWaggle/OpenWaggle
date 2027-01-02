import type {
  ChangeRequestListQuery,
  ChangeRequestPageList,
  ChangeRequestWindowReadOptions,
} from '@shared/types/change-request-page'
import type { OpenWaggleApi } from '@shared/types/ipc'
import type { SessionHostEventPayload } from '@shared/types/session-host-event'
import { type QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  type AnyRouter,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router'
import { act, type RenderResult, render, screen, waitFor } from '@testing-library/react'
import { vi } from 'vitest'
import { createRendererQueryClient } from '@/queries/query-client'
import { SidebarPageFrame } from '@/shell'
import { NO_FILTERS } from '../../lib/pull-request-filters'
import { useChangeRequestSavedViewsStore } from '../../state/change-request-saved-views-store'
import { usePullRequestsViewStore } from '../../state/pull-requests-view-store'
import { PullRequestsPageBody } from '../PullRequestsPageBody'
import { answerRequest } from './pull-requests-page.detail-fixtures'

/*
 * The Pull requests page as the app mounts it: in the Sidebar page frame, under a memory router's
 * `/pages/$page` route, with the real queries. Only the preload bridge is a stand-in (`hostApi`),
 * answering from `host`. The route's search parser has its own test
 * (`routes/__tests__/-sidebar-page-route-search.unit.test.ts`); a feature may not import a route.
 */

type HostListener = (event: {
  readonly cursor: { readonly hostInstanceId: string; readonly sequence: number }
  readonly timestamp: number
  readonly payload: SessionHostEventPayload
}) => void

/** What the Host answers: each view's first page, and each host's later pages by `host:cursor`. */
export const host = {
  lists: new Map<string, ChangeRequestPageList | Error>(),
  pages: new Map<string, ChangeRequestPageList>(),
  listeners: new Set<HostListener>(),
}

/** `listHostChangeRequests` answering from `host`; a view with nothing set stays unanswered. */
function listHostChangeRequests(
  query: ChangeRequestListQuery,
  options?: ChangeRequestWindowReadOptions,
) {
  if (options?.cached) return Promise.resolve({ hosts: [] })
  const answer =
    query.page === undefined
      ? host.lists.get(query.view)
      : host.pages.get(`${query.page.host}:${query.page.cursor}`)
  if (answer === undefined) return new Promise<never>(() => {})
  return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer)
}

/** The bridge members the page calls, each a spy; a test may replace any of them. */
export function hostApi() {
  return {
    listHostChangeRequests: vi.fn(listHostChangeRequests),
    readChangeRequestFigure: vi.fn<OpenWaggleApi['readChangeRequestFigure']>(async () => ({
      count: 0,
      capped: false,
      hosts: [],
    })),
    readChangeRequestLinkedSessions: vi.fn<OpenWaggleApi['readChangeRequestLinkedSessions']>(
      async () => ({ requests: [] }),
    ),
    readChangeRequest: vi.fn<OpenWaggleApi['readChangeRequest']>(async (target, request) =>
      answerRequest(target, request),
    ),
    writeChangeRequest: vi.fn<OpenWaggleApi['writeChangeRequest']>(),
    onSessionHostEvent: (listener: HostListener) => {
      host.listeners.add(listener)
      return () => host.listeners.delete(listener)
    },
    onSessionHostResyncRequired: () => () => undefined,
  }
}

/** The Host publishes `change-requests-changed` for the request at `url`. */
export function hostChanged(url: string, key: string) {
  act(() => {
    for (const listener of host.listeners) {
      listener({
        cursor: { hostInstanceId: 'host', sequence: 1 },
        timestamp: 1,
        payload: { kind: 'change-requests-changed', key, url, change: 'write' },
      })
    }
  })
}

/** The Host publishes `session-list-changed` for the Session, as a delete or an archive does. */
export function hostSessionListChanged(
  sessionId: string,
  change: 'created' | 'updated' | 'archived' | 'unarchived' | 'deleted',
) {
  act(() => {
    for (const listener of host.listeners) {
      listener({
        cursor: { hostInstanceId: 'host', sequence: 1 },
        timestamp: 1,
        payload: { kind: 'session-list-changed', sessionId, change },
      })
    }
  })
}

export function resetPage() {
  host.lists.clear()
  host.pages.clear()
  host.listeners.clear()
  usePullRequestsViewStore.setState({
    tab: 'all',
    filters: NO_FILTERS,
    search: '',
    removedView: null,
  })
  useChangeRequestSavedViewsStore.setState({ views: [] })
}

/** The rendered page, with its router and query client. */
export interface PageView extends RenderResult {
  readonly router: AnyRouter
  readonly client: QueryClient
}

/** Renders the page at `search` (as the link carries it) and waits for its chunk to load. */
export async function renderPullRequestsPage(search = '') {
  const root = createRootRoute({ component: Outlet })
  const routeTree = root.addChildren([
    createRoute({
      getParentRoute: () => root,
      path: '/pages/$page',
      component: () => (
        <SidebarPageFrame title="Pull requests">
          <PullRequestsPageBody />
        </SidebarPageFrame>
      ),
    }),
    createRoute({ getParentRoute: () => root, path: '$', component: () => <p>Elsewhere</p> }),
  ])
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [`/pages/pull-requests${search}`] }),
    scrollRestoration: () => false,
  })
  const client = createRendererQueryClient()
  const view = render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  // The list's pane is there once the page's chunk loaded, hidden on a narrow page with a request.
  await waitFor(() => pane('Pull requests'), { timeout: 5000 })
  const page: PageView = { ...view, router, client }
  return page
}

/** A pane by its name, found even while hidden, when it has no role to a screen reader. */
export function pane(name: 'Pull requests' | 'Request') {
  const element = document.querySelector<HTMLElement>(`section[aria-label="${name}"]`)
  if (element === null) throw new Error(`No ${name} pane`)
  return element
}

export const rows = () => screen.getAllByRole('button', { name: /pull request:/ })
export const row = (title: string) => screen.getByRole('button', { name: new RegExp(title) })

/** The page's width as its layout measures it. */
export function setWidth(width: number) {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, width, 800),
  )
}
