import type {
  ChangeRequestCapabilities,
  ChangeRequestListFilters,
  ChangeRequestOutcome,
} from '@shared/types/change-request-driver'
import type { ChangeRequestSummary } from '@shared/types/change-request-hosted'
import type {
  ChangeRequestHostList,
  ChangeRequestHostRows,
  ChangeRequestListCapabilities,
  ChangeRequestListQuery,
  ChangeRequestPageList,
} from '@shared/types/change-request-page'
import { foldsNameCase } from '@shared/utils/change-request-url'
import { isUnfilteredFirstPage } from './change-request-list-snapshot-store'
import {
  type ChangeRequestPageBackend,
  type ChangeRequestPageHost,
  type ChangeRequestProjectRepository,
  matchProjectRepository,
  type SummaryRows,
} from './change-request-page-backend'
import {
  DEFAULT_PAGE_LIST_LIMIT,
  keepsRow,
  listThroughProjects,
} from './change-request-page-project-list'
import {
  type HostRows,
  SYNCED_HEADS_WAIT_MS,
  syncedHeads,
  withSyncedHead,
} from './change-request-page-synced-heads'
import type { ChangeRequestService } from './change-request-service'
import { failure } from './change-request-url-target'

/*
 * The Pull requests page's list (issue #702, stories 35 to 37): the requests of a view across
 * every host OpenWaggle knows, one part per host, so a host with no credential or out of quota
 * leaves the others. A host whose driver searches the host gets the filters it applies itself in
 * its query (GitHub: repository, draft, label, author, checks); the Host then applies every
 * filter to what comes back, so a filter a driver lacks still holds. A host whose driver cannot
 * search is listed through the repositories of the person's projects on it.
 */

/** `owner/name` of the filtered projects' repositories on one host, or undefined for no filter. */
function filteredRepositories(
  host: ChangeRequestPageHost,
  query: ChangeRequestListQuery,
  projects: readonly ChangeRequestProjectRepository[],
) {
  if (query.filters.projectPaths === undefined) return undefined
  const paths = new Set(query.filters.projectPaths)
  const seen = new Set<string>()
  const repositories: string[] = []
  for (const project of projects) {
    if (
      !paths.has(project.projectPath) ||
      project.repository.provider !== host.provider ||
      project.repository.host.toLowerCase() !== host.host.toLowerCase()
    ) {
      continue
    }
    const fullName = `${project.repository.owner}/${project.repository.repository}`
    const key = foldsNameCase(project.repository.provider) ? fullName.toLowerCase() : fullName
    if (seen.has(key)) continue
    seen.add(key)
    repositories.push(fullName)
  }
  return repositories
}

function listFilters(query: ChangeRequestListQuery, repositories: readonly string[] | undefined) {
  const { draft, labels, author, checks } = query.filters
  const filters: ChangeRequestListFilters = {
    ...(repositories === undefined ? {} : { repositories }),
    ...(draft === undefined ? {} : { draft }),
    ...(labels === undefined ? {} : { labels }),
    ...(author === undefined ? {} : { author }),
    ...(checks === undefined ? {} : { checks }),
  }
  return filters
}

async function listAcrossHost(
  service: ChangeRequestService,
  host: ChangeRequestPageHost,
  query: ChangeRequestListQuery,
  filters: ChangeRequestListFilters,
  fresh: boolean,
) {
  const page = await service.listInvolvingViewer(
    {
      target: { provider: host.provider, host: host.host },
      involvement: query.view,
      state: query.state,
      limit: query.limit ?? DEFAULT_PAGE_LIST_LIMIT,
      ...(query.page === undefined ? {} : { cursor: query.page.cursor }),
      filters,
    },
    fresh ? { fresh: true } : {},
  )
  if (!page.ok) return page
  const rows: SummaryRows = {
    items: page.value.items.filter((row: ChangeRequestSummary) => keepsRow(row, filters)),
    nextCursor: page.value.nextCursor,
  }
  const outcome: ChangeRequestOutcome<SummaryRows> = { ok: true, value: rows }
  return outcome
}

export function listCapabilities(capabilities: ChangeRequestCapabilities) {
  const { listStates, hostWideList, hostListFilters, listChecks, draftRequests, labels } =
    capabilities
  const value: ChangeRequestListCapabilities = {
    listStates,
    hostWideList,
    hostListFilters,
    // Whether the rows say how their checks stand, which the Checks filter needs.
    checks: listChecks,
    draftRequests,
    labels,
  }
  return value
}

interface HostListInput {
  readonly service: ChangeRequestService
  readonly host: ChangeRequestPageHost
  readonly query: ChangeRequestListQuery
  readonly projects: readonly ChangeRequestProjectRepository[]
  readonly githubConnected: boolean
  readonly fresh: boolean
  readonly backend: ChangeRequestPageBackend
  readonly startEpoch: number | undefined
}

function seededReviewPart(input: HostListInput, unfiltered: boolean) {
  if (input.fresh || !unfiltered) return null
  if (input.query.view !== 'review-requested' || input.query.state !== 'open') return null
  return input.backend.listSnapshot?.freshFigureHostList(input.host) ?? null
}

/** Fills TanStack Source synced heads inside its own host branch so other hosts never wait on it. */
async function withSourceSyncedHeads(part: ChangeRequestHostList, input: HostListInput) {
  if (part.provider !== 'tanstack-source' || !input.githubConnected || !part.outcome.ok) {
    return part
  }
  const heads = await syncedHeads(
    input.service,
    { parts: [hostRows(part)], githubConnected: input.githubConnected },
    SYNCED_HEADS_WAIT_MS,
    input.fresh,
  )
  return withHeads(part, heads)
}

/** One host's part, or null when the project filter names no repository on it. */
async function listHost(input: HostListInput) {
  const { service, host, query, projects, fresh, backend } = input
  const repositories = filteredRepositories(host, query, projects)
  if (repositories?.length === 0) return null
  const unfiltered = isUnfilteredFirstPage(query)
  const seeded = seededReviewPart(input, unfiltered)
  if (seeded !== null) {
    const filled = await withSourceSyncedHeads(seeded, input)
    if (filled !== seeded && filled.outcome.ok) {
      backend.listSnapshot?.rememberHostList(query.view, query.state, filled, input.startEpoch)
    }
    return filled
  }
  const capabilities: ChangeRequestCapabilities | null = service.capabilities(host.provider)
  if (capabilities === null) {
    const part: ChangeRequestHostList = {
      ...host,
      scope: 'host',
      capabilities: null,
      outcome: failure('unsupported', `OpenWaggle has no driver for ${host.host}.`),
    }
    return part
  }
  const filters = listFilters(query, repositories)
  const scope = capabilities.hostWideList ? 'host' : 'projects'
  const outcome =
    scope === 'host'
      ? await listAcrossHost(service, host, query, filters, fresh)
      : await listThroughProjects({ service, host, query, filters, projects, capabilities, fresh })
  const part = await withSourceSyncedHeads(
    {
      ...host,
      scope,
      capabilities: listCapabilities(capabilities),
      outcome: withProjects(outcome, projects),
    },
    input,
  )
  if (unfiltered && part.outcome.ok) {
    backend.listSnapshot?.rememberHostList(query.view, query.state, part, input.startEpoch)
  }
  return part
}

/** Each row with the project here whose repository it is (stories 37 and 45). */
function withProjects(
  outcome: ChangeRequestOutcome<SummaryRows>,
  projects: readonly ChangeRequestProjectRepository[],
) {
  if (!outcome.ok) return outcome
  const rows: ChangeRequestHostRows = {
    ...outcome.value,
    items: outcome.value.items.map((row) => {
      const matched = matchProjectRepository(projects, row.repository)
      return {
        ...row,
        projectPath: matched?.projectPath ?? null,
        ...(matched === null ? {} : { projectMatchedByOrigin: matched.isOrigin }),
      }
    }),
  }
  const annotated: ChangeRequestOutcome<ChangeRequestHostRows> = { ...outcome, value: rows }
  return annotated
}

function hostRows(part: ChangeRequestHostList) {
  const rows: HostRows = {
    provider: part.provider,
    rows: part.outcome.ok ? part.outcome.value.items : [],
  }
  return rows
}

/** A part whose TanStack Source rows have the heads the synced-request rule needs (ADR 0109). */
function withHeads(part: ChangeRequestHostList, heads: ReadonlyMap<string, string>) {
  if (!part.outcome.ok || heads.size === 0) return part
  const { value } = part.outcome
  const items = value.items.map((row) => withSyncedHead(row, heads))
  const filled: ChangeRequestHostList = {
    ...part,
    outcome: { ok: true, value: { ...value, items } },
  }
  return filled
}

/** The hosts the query's filter keeps, for every page of it. */
function filteredHosts(query: ChangeRequestListQuery, hosts: readonly ChangeRequestPageHost[]) {
  const named = query.filters.hosts === undefined ? null : new Set(query.filters.hosts)
  return hosts.filter((host) => named === null || named.has(host.host))
}

/** The hosts a read covers: the filter's, narrowed to a paged host or an explicit single host. */
function hostsToRead(
  hosts: readonly ChangeRequestPageHost[],
  page: ChangeRequestListQuery['page'],
  onlyHost?: string,
) {
  return hosts.filter((host) => {
    if (page !== undefined && page.host !== host.host) return false
    if (onlyHost !== undefined && onlyHost.toLowerCase() !== host.host.toLowerCase()) return false
    return true
  })
}

const NO_HOSTS: ChangeRequestPageList = { hosts: [] }

export interface ChangeRequestListReadOptions {
  readonly fresh?: boolean
  readonly cached?: boolean
  readonly host?: string
}

function normalizeOptions(options: boolean | ChangeRequestListReadOptions) {
  if (typeof options === 'boolean') return { fresh: options, cached: false, host: undefined }
  return {
    fresh: options.fresh === true,
    cached: options.cached === true && options.fresh !== true,
    host: options.host,
  }
}

/**
 * Reads the Pull requests page's list. `fresh` reads past the Host's 10 s cache without evicting
 * sibling views in flight; `cached` returns the Host's last-known snapshot without asking
 * providers; `host` narrows to one connected host while keeping synced-head detection whole.
 */
export async function listChangeRequestsForWindow(
  query: ChangeRequestListQuery,
  backend: ChangeRequestPageBackend,
  options: boolean | ChangeRequestListReadOptions = false,
) {
  const { fresh, cached, host: onlyHost } = normalizeOptions(options)
  const startEpoch = backend.listSnapshot?.currentEpoch()
  const filtered = filteredHosts(query, await backend.hosts().catch(() => []))
  const hosts = hostsToRead(filtered, query.page, onlyHost)
  // A Source row's GitHub copy may be in another view or page of this filter, so any GitHub host
  // the filter keeps gives the row's head a reason to be read (ADR 0109).
  const githubConnected = filtered.some((host) => host.provider === 'github')
  // Nothing connected reads nothing: no driver loads and no host is asked.
  if (hosts.length === 0) return NO_HOSTS
  if (cached) {
    return (await backend.listSnapshot?.readCached(query, hosts)) ?? NO_HOSTS
  }
  const parts = await backend.service().use(async (service) => {
    if (fresh) {
      for (const host of hosts) backend.listSnapshot?.forgetFigureHost(host)
    }
    // Every row names its project here, so the projects are always read (offline).
    const projects = await backend.projects().catch(() => [])
    const listed = (
      await Promise.all(
        hosts.map((host) =>
          listHost({ service, host, query, projects, githubConnected, fresh, backend, startEpoch }),
        ),
      )
    ).flatMap((part) => (part === null ? [] : [part]))
    return { ok: true as const, value: listed }
  })
  const result: ChangeRequestPageList = {
    hosts: parts.ok
      ? parts.value
      : hosts.map((host) => ({
          ...host,
          scope: 'host' as const,
          capabilities: null,
          outcome: parts,
        })),
  }
  return result
}
