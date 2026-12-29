import type { OpenWaggleApi } from '@shared/types/ipc'
import type {
  IssueCreateResult,
  IssueHostList,
  IssueListCapabilities,
  IssueListQuery,
  IssuePageDetail,
  IssuePageList,
  IssuePageRow,
  IssueProjectRepository,
  IssueSectionRead,
  IssueSectionRequest,
  IssueWriteResult,
} from '@shared/types/issue-page'
import type {
  IssueCapabilities,
  IssueComment,
  IssueDetail,
  IssueOutcome,
  IssueTemplatesResult,
} from '@shared/types/issue-tracker'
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
import { type RenderResult, render, waitFor } from '@testing-library/react'
import { vi } from 'vitest'
import { createRendererQueryClient } from '@/queries/query-client'
import { SidebarPageFrame } from '@/shell'
import { NO_ISSUE_FILTERS } from '../../lib/issue-filters'
import { useIssueSavedViewsStore } from '../../state/issue-saved-views-store'
import { useIssuesViewStore } from '../../state/issues-view-store'
import { IssuesPageBody } from '../IssuesPageBody'

export const FULL_LIST_CAPABILITIES: IssueListCapabilities = {
  listStates: ['open', 'closed', 'all'],
  hostWideList: true,
  hostListFilters: ['repositories', 'labels', 'author', 'assignee', 'search'],
  labels: true,
  assignees: true,
  create: true,
  templates: true,
}

export const FULL_CAPABILITIES: IssueCapabilities = {
  ...FULL_LIST_CAPABILITIES,
  comments: true,
  edit: true,
  editComment: true,
  editState: true,
  stateReasons: true,
  reactions: true,
  images: true,
  viewerPermissions: true,
}

export function makeIssueRow(number: number, overrides: Partial<IssuePageRow> = {}) {
  const tracker = overrides.tracker ?? 'github'
  const host = overrides.host ?? (tracker === 'gitlab' ? 'gitlab.example.test' : 'github.com')
  const repository = overrides.repository ?? 'acme/widgets'
  const row: IssuePageRow = {
    tracker,
    host,
    repository,
    number,
    url: `https://${host}/${repository}/issues/${String(number)}`,
    title: `Issue ${String(number)}`,
    state: 'open',
    stateReason: null,
    author: { login: 'mona', name: 'Mona', avatarUrl: null },
    assignees: [],
    labels: [],
    commentCount: 0,
    createdAt: '2026-12-20T10:00:00Z',
    updatedAt: `2026-12-28T10:0${String(number % 10)}:00Z`,
    closedAt: null,
    projectPath: '/workspace/acme-widgets',
    ...overrides,
  }
  return row
}

export function makeIssueDetail(number: number, overrides: Partial<IssueDetail> = {}) {
  const row = makeIssueRow(number, overrides)
  const detail: IssueDetail = {
    ...row,
    body: `Details for issue #${String(number)}.`,
    reactions: [],
    locked: false,
    ...overrides,
  }
  return detail
}

export function makePageDetail(detail: IssueDetail, overrides: Partial<IssuePageDetail> = {}) {
  const page: IssuePageDetail = {
    detail,
    permissions: {
      canEdit: true,
      canComment: true,
      canEditState: true,
      canEditLabels: true,
      canEditAssignees: true,
      canCreate: true,
    },
    capabilities: FULL_CAPABILITIES,
    projectPath: '/workspace/acme-widgets',
    ...overrides,
  }
  return page
}

export function makeComment(id: string, overrides: Partial<IssueComment> = {}) {
  const comment: IssueComment = {
    id,
    author: { login: 'mona', name: 'Mona', avatarUrl: null },
    body: `Comment ${id}`,
    createdAt: '2026-12-28T11:00:00Z',
    updatedAt: '2026-12-28T11:00:00Z',
    url: null,
    reactions: [],
    viewerCanUpdate: true,
    ...overrides,
  }
  return comment
}

export function makeHostList(
  items: readonly IssuePageRow[],
  overrides: Partial<IssueHostList> & { readonly nextCursor?: string | null } = {},
) {
  const { nextCursor = null, ...rest } = overrides
  const hostList: IssueHostList = {
    tracker: 'github',
    host: 'github.com',
    scope: 'host',
    capabilities: FULL_LIST_CAPABILITIES,
    outcome: { ok: true, value: { items, nextCursor } },
    ...rest,
  }
  return hostList
}

export const DEFAULT_PROJECTS: readonly IssueProjectRepository[] = [
  {
    projectPath: '/workspace/acme-widgets',
    tracker: 'github',
    host: 'github.com',
    repository: 'acme/widgets',
    canCreate: true,
  },
]

export function makePageList(
  hosts: readonly IssueHostList[],
  projects: readonly IssueProjectRepository[] = DEFAULT_PROJECTS,
) {
  const list: IssuePageList = { hosts, projects }
  return list
}

export function createIssuesMockApi(handlers?: {
  readonly listHostIssues?: (query: IssueListQuery) => Promise<IssuePageList>
  readonly readIssue?: (
    target: { readonly url: string },
    section: IssueSectionRequest,
  ) => Promise<IssueSectionRead>
  readonly writeIssue?: () => Promise<IssueWriteResult>
  readonly createIssue?: () => Promise<IssueCreateResult>
  readonly readIssueTemplates?: () => Promise<IssueOutcome<IssueTemplatesResult>>
  readonly onSessionHostEvent?: OpenWaggleApi['onSessionHostEvent']
}) {
  return {
    listHostIssues: vi.fn<OpenWaggleApi['listHostIssues']>(
      handlers?.listHostIssues ?? (async () => makePageList([makeHostList([])])),
    ),
    readIssue: vi.fn<OpenWaggleApi['readIssue']>(
      handlers?.readIssue ??
        (async (_target, section) => {
          if (section === 'detail') {
            const read: IssueSectionRead = {
              section: 'detail',
              outcome: { ok: true, value: makePageDetail(makeIssueDetail(1)) },
            }
            return read
          }
          if (section === 'label-candidates') {
            const read: IssueSectionRead = {
              section: 'label-candidates',
              outcome: { ok: true, value: { items: [] } },
            }
            return read
          }
          if (section === 'assignee-candidates') {
            const read: IssueSectionRead = {
              section: 'assignee-candidates',
              outcome: { ok: true, value: { items: [] } },
            }
            return read
          }
          const read: IssueSectionRead = {
            section: 'comments',
            outcome: { ok: true, value: { items: [], nextCursor: null, totalCount: 0 } },
          }
          return read
        }),
    ),
    writeIssue: vi.fn<OpenWaggleApi['writeIssue']>(
      handlers?.writeIssue ??
        (async () => {
          const result: IssueWriteResult = { status: 'done' }
          return result
        }),
    ),
    createIssue: vi.fn<OpenWaggleApi['createIssue']>(
      handlers?.createIssue ??
        (async () => {
          const result: IssueCreateResult = {
            status: 'done',
            issue: makeIssueRow(99, { title: 'Created issue' }),
          }
          return result
        }),
    ),
    readIssueTemplates: vi.fn<OpenWaggleApi['readIssueTemplates']>(
      handlers?.readIssueTemplates ??
        (async () => {
          const result: IssueOutcome<IssueTemplatesResult> = {
            ok: true,
            value: { templates: [], blankIssuesEnabled: true, contactLinks: [] },
          }
          return result
        }),
    ),
    readIssueLinkedSessions: vi.fn<OpenWaggleApi['readIssueLinkedSessions']>(async () => ({
      byKey: {},
    })),
    linkIssue: vi.fn<OpenWaggleApi['linkIssue']>(async () => ({
      status: 'refused' as const,
      reason: 'invalid-url' as const,
      message: 'Not configured',
    })),
    unlinkIssue: vi.fn<OpenWaggleApi['unlinkIssue']>(async () => ({
      status: 'not-linked' as const,
    })),
    copyToClipboard: vi.fn<OpenWaggleApi['copyToClipboard']>(),
    onSessionHostEvent: vi.fn<OpenWaggleApi['onSessionHostEvent']>(
      handlers?.onSessionHostEvent ?? (() => () => undefined),
    ),
    onSessionHostResyncRequired: vi.fn<OpenWaggleApi['onSessionHostResyncRequired']>(
      () => () => undefined,
    ),
  }
}

export function resetIssuesStores() {
  useIssuesViewStore.setState({
    view: 'assigned',
    state: 'open',
    filters: NO_ISSUE_FILTERS,
    removedView: null,
  })
  useIssueSavedViewsStore.setState({ views: [] })
  window.localStorage.clear()
}

export interface IssuesPageView extends RenderResult {
  readonly router: AnyRouter
  readonly client: QueryClient
}

export async function renderIssuesPage(search = '') {
  const root = createRootRoute({ component: Outlet })
  const routeTree = root.addChildren([
    createRoute({
      getParentRoute: () => root,
      path: '/pages/$page',
      component: () => (
        <SidebarPageFrame title="Issues">
          <IssuesPageBody />
        </SidebarPageFrame>
      ),
    }),
    createRoute({ getParentRoute: () => root, path: '$', component: () => <p>Other</p> }),
  ])
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [`/pages/issues${search}`] }),
    scrollRestoration: () => false,
  })
  const client = createRendererQueryClient()
  const view = render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  await waitFor(() => {
    if (document.querySelector('section[aria-label="Issues"]') === null) {
      throw new Error('Waiting for Issues page')
    }
  })
  const page: IssuesPageView = { ...view, router, client }
  return page
}
