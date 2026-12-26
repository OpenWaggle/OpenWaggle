import type {
  ChangeRequestCapabilities,
  ChangeRequestListFilters,
  ChangeRequestOutcome,
} from '@shared/types/change-request-driver'
import type { ChangeRequestSummary } from '@shared/types/change-request-hosted'
import type { ChangeRequestListQuery } from '@shared/types/change-request-page'
import type {
  ChangeRequestPageHost,
  ChangeRequestProjectRepository,
} from './change-request-page-backend'
import type { ChangeRequestService } from './change-request-service'
import type { SummaryRows } from './change-request-page-backend'
import { failure } from './change-request-url-target'

/*
 * A host whose driver cannot search the host (GitLab today): its requests are read per repository
 * of the person's projects on it, merged newest first, and the view and filters are applied by
 * the Host. Such a part has no next page: each repository's first page is all it reads. A summary
 * names no assignee, so `mine` keeps the requests the person opened.
 */

/** Rows one host's page holds when the window asks for no other number. */
export const DEFAULT_PAGE_LIST_LIMIT = 50

const fold = (value: string) => value.toLowerCase()

/** Whether a row passes every filter; a filter whose field the row does not know drops it. */
export function keepsRow(row: ChangeRequestSummary, filters: ChangeRequestListFilters) {
  const { repositories, draft, labels, author, checks } = filters
  const name = fold(`${row.repository.owner}/${row.repository.repository}`)
  if (repositories !== undefined && !repositories.some((entry) => fold(entry) === name)) {
    return false
  }
  if (draft !== undefined && (row.state === 'draft') !== draft) return false
  if (author !== undefined && (row.author === null || fold(row.author) !== fold(author))) {
    return false
  }
  if (checks !== undefined && row.checksState !== checks) return false
  if (labels === undefined) return true
  const applied = new Set((row.labels ?? []).map((label) => fold(label.name)))
  return labels.every((label) => applied.has(fold(label)))
}

export interface ProjectListInput {
  readonly service: ChangeRequestService
  readonly host: ChangeRequestPageHost
  readonly query: ChangeRequestListQuery
  readonly filters: ChangeRequestListFilters
  readonly projects: readonly ChangeRequestProjectRepository[]
  readonly capabilities: ChangeRequestCapabilities
}

/** One checkout of each repository of the person's projects on the host. */
function hostRepositories(
  host: ChangeRequestPageHost,
  projects: readonly ChangeRequestProjectRepository[],
) {
  const byName = new Map<string, ChangeRequestProjectRepository>()
  for (const project of projects) {
    const { repository } = project
    if (repository.provider !== host.provider || fold(repository.host) !== fold(host.host)) continue
    const key = `${repository.owner}/${repository.repository}`
    if (!byName.has(key)) byName.set(key, project)
  }
  return [...byName.values()]
}

/**
 * A view the host cannot answer. GitLab's driver on this branch answers none of them (its CLI
 * names no author), so a GitLab host says that once, whatever the view.
 */
function unlisted(host: ChangeRequestPageHost, sentence: string) {
  return failure(
    'unsupported',
    host.provider === 'gitlab'
      ? `OpenWaggle does not list merge requests from ${host.host} yet. Open one from a session's Summary.`
      : sentence,
  )
}

/** Why this host cannot answer the view, or null when it can. */
function refusal(input: ProjectListInput) {
  const { host, query, capabilities } = input
  if (query.view === 'review-requested') {
    return unlisted(
      host,
      `OpenWaggle cannot tell which requests on ${host.host} wait on your review yet.`,
    )
  }
  if (query.view === 'involved') {
    return unlisted(
      host,
      `OpenWaggle cannot tell which requests on ${host.host} involve you yet. Use "Mine" there.`,
    )
  }
  if (!capabilities.listStates.includes(query.state)) {
    return unlisted(host, `OpenWaggle cannot list ${query.state} requests on ${host.host}.`)
  }
  return null
}

function newestFirst(a: ChangeRequestSummary, b: ChangeRequestSummary) {
  return (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '')
}

export async function listThroughProjects(input: ProjectListInput) {
  const refused = refusal(input)
  if (refused !== null) return refused
  const { service, host, query, filters } = input
  const repositories = hostRepositories(host, input.projects)
  const limit = query.limit ?? DEFAULT_PAGE_LIST_LIMIT
  const pages = await Promise.all(
    repositories.map((project) =>
      service.list({
        target: { repository: project.repository, workingPath: project.projectPath },
        state: query.state,
        limit,
      }),
    ),
  )
  const answered = pages.flatMap((page) => (page.ok ? [page.value] : []))
  const firstFailure = pages.find((page) => !page.ok)
  if (answered.length === 0 && firstFailure !== undefined) return firstFailure
  const rows = answered.flatMap((page) => page.items)
  const first = repositories[0]
  const viewer =
    first === undefined
      ? null
      : await service.viewer({ repository: first.repository, workingPath: first.projectPath })
  if (viewer !== null && !viewer.ok) return viewer
  if (rows.some((row) => row.author === null)) {
    return unlisted(host, `OpenWaggle cannot tell who opened the requests on ${host.host} yet.`)
  }
  const login = viewer === null ? null : fold(viewer.value.login)
  const value: SummaryRows = {
    items: rows
      .filter((row) => row.author !== null && fold(row.author) === login && keepsRow(row, filters))
      .sort(newestFirst)
      .slice(0, limit),
    nextCursor: null,
  }
  const outcome: ChangeRequestOutcome<SummaryRows> = { ok: true, value }
  return outcome
}
