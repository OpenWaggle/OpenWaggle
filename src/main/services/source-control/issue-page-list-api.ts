import { safeDecodeUnknown } from '@shared/schema'
import { changeRequestReadOptionsSchema } from '@shared/schemas/change-request-page'
import { issueListQuerySchema } from '@shared/schemas/issue-page'
import type {
  IssueHostList,
  IssueListCapabilities,
  IssueListQuery,
  IssueListView,
  IssuePageList,
  IssuePageRow,
  IssueProjectRepository,
} from '@shared/types/issue-page'
import type {
  IssueListFilters,
  IssueRepositoryTarget,
  IssueSummary,
} from '@shared/types/issue-tracker'
import { sourceControlHostKey } from '@shared/types/source-control'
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

export function splitIssueRepository(full: string) {
  const slash = full.lastIndexOf('/')
  if (slash <= 0 || slash >= full.length - 1) return null
  return { owner: full.slice(0, slash), repository: full.slice(slash + 1) }
}

function matchesRepositoryAndLabels(row: IssueSummary, filters: IssueListFilters) {
  if (filters.repositories && filters.repositories.length > 0) {
    const repoLower = row.repository.toLowerCase()
    if (!filters.repositories.some((r) => r.toLowerCase() === repoLower)) return false
  }
  if (filters.labels && filters.labels.length > 0) {
    const carried = new Set(row.labels.map((l) => l.name.toLowerCase()))
    if (!filters.labels.every((l) => carried.has(l.toLowerCase()))) return false
  }
  return true
}

function matchesPeopleAndSearch(row: IssueSummary, filters: IssueListFilters) {
  if (filters.author) {
    if ((row.author?.login.toLowerCase() ?? '') !== filters.author.toLowerCase()) return false
  }
  if (filters.assignee) {
    const want = filters.assignee.toLowerCase()
    if (!row.assignees.some((a) => a.login.toLowerCase() === want)) return false
  }
  if (filters.search) {
    const needle = filters.search.toLowerCase()
    if (!row.title.toLowerCase().includes(needle) && !String(row.number).includes(needle)) {
      return false
    }
  }
  return true
}

function matchesRow(row: IssueSummary, filters: IssueListFilters) {
  return matchesRepositoryAndLabels(row, filters) && matchesPeopleAndSearch(row, filters)
}

function filterRows(rows: readonly IssueSummary[], filters: IssueListFilters | undefined) {
  if (filters === undefined) return rows
  return rows.filter((row) => matchesRow(row, filters))
}

/** Most repositories of the open projects one host's "All" list reads on top of its host list. */
const MAX_PROJECT_REPOSITORIES = 20

function hostProjectsOf(
  projects: readonly IssueProjectRepository[],
  entry: { readonly tracker: string; readonly host: string },
) {
  return projects.filter(
    (p) =>
      p.tracker === entry.tracker &&
      sourceControlHostKey(p.host) === sourceControlHostKey(entry.host),
  )
}

/**
 * The issues of the open projects' repositories on one host, newest first, whoever they involve:
 * a host-wide list holds only what involves the viewer, so a repository's other issues appear
 * only here. A repository that cannot be read is left out; the host's own list reports failures.
 * Projects sharing a repository (worktrees, clones) are read once.
 */
async function listProjectRepositories(
  service: IssueTrackerService,
  hostProjects: readonly IssueProjectRepository[],
  query: Pick<IssueListQuery, 'state' | 'filters'>,
  limit: number,
) {
  const named = new Set((query.filters?.repositories ?? []).map((name) => name.toLowerCase()))
  const seen = new Set<string>()
  const distinct: IssueProjectRepository[] = []
  for (const project of hostProjects) {
    const key = project.repository.toLowerCase()
    if (seen.has(key) || (named.size > 0 && !named.has(key))) continue
    seen.add(key)
    distinct.push(project)
  }
  const pages = await Promise.all(
    distinct.slice(0, MAX_PROJECT_REPOSITORIES).map(async (project) => {
      const split = splitIssueRepository(project.repository)
      if (split === null) return []
      const repoTarget: IssueRepositoryTarget = {
        tracker: project.tracker,
        host: project.host,
        owner: split.owner,
        repository: split.repository,
      }
      const page = await service.list({
        target: repoTarget,
        state: query.state,
        limit,
        ...(query.filters === undefined ? {} : { filters: query.filters }),
      })
      if (!page.ok) return []
      return filterRows(page.value.items, query.filters).map((item) => ({
        ...item,
        projectPath: project.projectPath,
      }))
    }),
  )
  return pages.flat()
}

/**
 * One repository-list row per project remote, as the page's projects: the Pull requests page's
 * catalogue gives every remote of a project (`origin` first), so a project whose `origin` is on
 * TanStack Source still names its `github` remote's repository.
 */
export function issueProjectRepositories(
  entries: readonly {
    readonly projectPath: string
    readonly remoteName?: string
    readonly repository: {
      readonly provider: string
      readonly host: string
      readonly owner: string
      readonly repository: string
    }
  }[],
) {
  return entries.map((entry) => {
    const repo: IssueProjectRepository = {
      projectPath: entry.projectPath,
      tracker: entry.repository.provider,
      host: entry.repository.host,
      repository: `${entry.repository.owner}/${entry.repository.repository}`,
      // Creating stays with `origin`, as before: another remote (`upstream`, a fork's parent) is
      // listed and read, not offered as a place to file.
      canCreate: (entry.remoteName ?? 'origin') === 'origin',
    }
    return repo
  })
}

/** Rows merged newest first, one per address, the one naming its project first. */
function mergedRows(rows: readonly IssuePageRow[]) {
  const byUrl = new Map<string, IssuePageRow>()
  for (const row of rows) {
    if (byUrl.get(row.url)?.projectPath) continue
    byUrl.set(row.url, row)
  }
  return [...byUrl.values()].toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt))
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
