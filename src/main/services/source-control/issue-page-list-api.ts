import { safeDecodeUnknown } from '@shared/schema'
import { changeRequestReadOptionsSchema } from '@shared/schemas/change-request-page'
import { issueListQuerySchema } from '@shared/schemas/issue-page'
import type {
  IssueHostList,
  IssueListCapabilities,
  IssueListView,
  IssuePageList,
  IssuePageRow,
  IssueProjectRepository,
} from '@shared/types/issue-page'
import { sourceControlHostKey } from '@shared/types/source-control'
import {
  filterRows,
  hostProjectsOf,
  listProjectRepositories,
  mergedRows,
} from './issue-page-project-rows'
import type { IssueTrackerService } from './issue-tracker-service'
import type { IssuePageBackend, IssueWindowAnswer } from './issue-page-api'

const DEFAULT_LIST_LIMIT = 30

function viewToInvolvement(view: IssueListView) {
  if (view === 'assigned') return 'assigned' as const
  if (view === 'authored') return 'authored' as const
  if (view === 'involved') return 'involved' as const
  return 'all' as const
}

function toListCapabilities(caps: ReturnType<IssueTrackerService['capabilities']>) {
  if (caps === null) return null
  const subset: IssueListCapabilities = {
    listStates: caps.listStates,
    hostWideList: caps.hostWideList,
    hostListFilters: caps.hostListFilters,
    labels: caps.labels,
    assignees: caps.assignees,
    create: caps.create,
    templates: caps.templates,
  }
  return subset
}

export { issueProjectRepositories, splitIssueRepository } from './issue-page-project-rows'

export function projectPathForIssue(
  projects: readonly IssueProjectRepository[],
  tracker: string,
  host: string,
  repository: string,
) {
  const hostKey = sourceControlHostKey(host)
  const repoLower = repository.toLowerCase()
  const found = projects.find(
    (p) =>
      p.tracker === tracker &&
      sourceControlHostKey(p.host) === hostKey &&
      p.repository.toLowerCase() === repoLower,
  )
  return found?.projectPath ?? null
}

export async function listIssuesFromWindow(
  rawQuery: unknown,
  backend: IssuePageBackend,
  rawOptions?: unknown,
) {
  const decodedQuery = safeDecodeUnknown(issueListQuerySchema, rawQuery)
  if (!decodedQuery.success) {
    const invalid: IssueWindowAnswer<IssuePageList> = {
      ok: false,
      invalid: 'Invalid issue list query.',
    }
    return invalid
  }
  const decodedOptions =
    rawOptions === undefined
      ? { success: true as const, data: {} }
      : safeDecodeUnknown(changeRequestReadOptionsSchema, rawOptions)
  if (!decodedOptions.success) {
    const invalid: IssueWindowAnswer<IssuePageList> = {
      ok: false,
      invalid: 'Invalid issue read options.',
    }
    return invalid
  }

  const query = decodedQuery.data
  const fresh = decodedOptions.data.fresh === true
  const [allHosts, projects] = await Promise.all([backend.hosts(), backend.projects()])
  const targetHosts = query.page
    ? allHosts.filter(
        (h) =>
          h.tracker === query.page?.tracker &&
          sourceControlHostKey(h.host) === sourceControlHostKey(query.page.host),
      )
    : query.host
      ? allHosts.filter(
          (h) => sourceControlHostKey(h.host) === sourceControlHostKey(query.host ?? ''),
        )
      : allHosts

  const limit = query.limit ?? DEFAULT_LIST_LIMIT
  const hosts: IssueHostList[] = await Promise.all(
    targetHosts.map(async (entry) => {
      const state: { capabilities: IssueListCapabilities | null } = { capabilities: null }
      const outcome = await backend.service(async (service) => {
        if (fresh) service.forgetHostLists(entry.tracker, entry.host)
        const caps = service.capabilities(entry.tracker)
        state.capabilities = toListCapabilities(caps)
        if (caps?.hostWideList) {
          const page = await service.listInvolvingViewer({
            target: { tracker: entry.tracker, host: entry.host },
            involvement: viewToInvolvement(query.view),
            state: query.state,
            limit,
            ...(query.page === undefined ? {} : { cursor: query.page.cursor }),
            ...(query.filters === undefined ? {} : { filters: query.filters }),
          })
          if (!page.ok) return page
          const items: IssuePageRow[] = filterRows(page.value.items, query.filters).map((item) => ({
            ...item,
            projectPath: projectPathForIssue(projects, item.tracker, item.host, item.repository),
          }))
          // "All" is every issue of the repositories the person has open, not only what involves
          // them: GitHub's and GitLab's host-wide lists answer only for the viewer. Later pages
          // continue the host list alone.
          if (query.view !== 'all' || query.page !== undefined) {
            return { ok: true, value: { items, nextCursor: page.value.nextCursor } }
          }
          const fromProjects = await listProjectRepositories(
            service,
            hostProjectsOf(projects, entry),
            query,
            limit,
          )
          // The repositories have no cursor, so their rows are bounded instead: the newest `limit`
          // the host list does not hold already. Older ones are reached with the Repository
          // filter, which pages the host's own search.
          const hostUrls = new Set(items.map((row) => row.url))
          const extra = mergedRows(fromProjects)
            .filter((row) => !hostUrls.has(row.url))
            .slice(0, limit)
          return {
            ok: true,
            value: {
              items: mergedRows([...items, ...extra]),
              nextCursor: page.value.nextCursor,
            },
          }
        }
        const collected = await listProjectRepositories(
          service,
          hostProjectsOf(projects, entry),
          query,
          limit,
        )
        return {
          ok: true,
          value: { items: mergedRows(collected).slice(0, limit), nextCursor: null },
        }
      })
      return {
        tracker: entry.tracker,
        host: entry.host,
        scope: state.capabilities?.hostWideList === true ? 'host' : 'projects',
        capabilities: state.capabilities,
        outcome,
      }
    }),
  )

  const answer: IssueWindowAnswer<IssuePageList> = { ok: true, value: { hosts, projects } }
  return answer
}
