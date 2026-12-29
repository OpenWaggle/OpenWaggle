import type { ChangeRequestOutcome } from '@shared/types/change-request-driver'
import type { ChangeRequestSummary } from '@shared/types/change-request-hosted'
import type {
  ChangeRequestHostFigure,
  ChangeRequestHostList,
  ChangeRequestReviewFigure,
} from '@shared/types/change-request-page'
import {
  type ChangeRequestPageBackend,
  type ChangeRequestPageHost,
  type ChangeRequestProjectRepository,
  projectPathOf,
} from './change-request-page-backend'
import { syncedPairs, syncedRequestKey } from '@shared/utils/synced-change-requests'
import { listCapabilities } from './change-request-page-list'
import {
  SYNCED_HEADS_WAIT_MS,
  syncedHeads,
  withSyncedHead,
} from './change-request-page-synced-heads'
import type { ChangeRequestService } from './change-request-service'

/*
 * The Sidebar's figure (issue #702, story 34): open requests waiting on the person's review, one
 * small search per host that can search the host. The count is the search's own total when the
 * host gives one, otherwise the rows of one page, "20+" past it. The service caches each host's
 * answer as it caches any list, so the figure read at startup and on every change costs at most
 * one search per host per cache lifetime.
 *
 * A request synced between GitHub and TanStack Source counts once (ADR 0109): it is taken off the
 * Source host's count, so each host's figure still adds up to the total. A pair is found only
 * among the rows each host's figure read, so only those rows' Source heads are read.
 */

const NO_FIGURE: ChangeRequestReviewFigure = { count: 0, capped: false, hosts: [] }

/** Rows one host's figure reads when its search gives no total. */
export const REVIEW_FIGURE_LIMIT = 20

type HostCount = ChangeRequestHostFigure['outcome']

interface HostRead {
  readonly host: ChangeRequestPageHost
  readonly outcome: HostCount
  /** The rows the count read, for finding synced pairs and seeding the list snapshot. */
  readonly rows: readonly ChangeRequestSummary[]
  /** Cursor for the next page, or null when `rows` is the complete list. */
  readonly nextCursor: string | null
}

async function hostCount(
  service: ChangeRequestService,
  host: ChangeRequestPageHost,
  fresh: boolean,
) {
  const page = await service.listInvolvingViewer(
    {
      target: { provider: host.provider, host: host.host },
      involvement: 'review-requested',
      state: 'open',
      limit: REVIEW_FIGURE_LIMIT,
    },
    fresh ? { fresh: true } : {},
  )
  if (!page.ok) {
    const failed: HostRead = { host, outcome: page, rows: [], nextCursor: null }
    return failed
  }
  const { totalCount, items, nextCursor } = page.value
  const outcome: HostCount =
    totalCount === undefined
      ? { ok: true, value: { count: items.length, capped: nextCursor !== null } }
      : { ok: true, value: { count: totalCount, capped: false } }
  const read: HostRead = { host, outcome, rows: items, nextCursor }
  return read
}

/**
 * The rows whose heads can make a pair here: the figure pairs only the rows its own reads gave, so
 * a Source row is read for only when a GitHub row of the figure has its path and number. The
 * page's list reads wider, since the window pairs across views and pages.
 */
function pairableParts(reads: readonly HostRead[]) {
  const githubKeys = new Set(
    reads
      .filter((read) => read.host.provider === 'github')
      .flatMap((read) => read.rows.map(syncedRequestKey)),
  )
  return reads.map((read) => ({
    provider: read.host.provider,
    rows:
      read.host.provider === 'tanstack-source'
        ? read.rows.filter((row) => githubKeys.has(syncedRequestKey(row)))
        : read.rows,
  }))
}

/** Seeds the Host's list snapshot from the rows `figure` already read, with zero extra API calls. */
function seedListSnapshot(
  service: ChangeRequestService,
  backend: ChangeRequestPageBackend,
  reads: readonly HostRead[],
  heads: ReadonlyMap<string, string>,
  projects: readonly ChangeRequestProjectRepository[],
  githubConnected: boolean,
  startEpoch: number | undefined,
) {
  const snapshot = backend.listSnapshot
  if (snapshot === undefined) return
  for (const read of reads) {
    if (!read.outcome.ok) continue
    const capabilities = service.capabilities(read.host.provider)
    if (capabilities === null) continue
    const items = read.rows.map((row) => ({
      ...withSyncedHead(row, heads),
      projectPath: projectPathOf(projects, row.repository),
    }))
    const part: ChangeRequestHostList = {
      ...read.host,
      scope: 'host',
      capabilities: listCapabilities(capabilities),
      outcome: { ok: true, value: { items, nextCursor: read.nextCursor } },
    }
    snapshot.rememberFigure(part, read.nextCursor === null, {
      githubConnected,
      ...(startEpoch === undefined ? {} : { expectedEpoch: startEpoch }),
    })
  }
}

/** Each host's figure, with the Source copies of GitHub rows it also counted taken off. */
async function foldedFigures(
  service: ChangeRequestService,
  reads: readonly HostRead[],
  fresh: boolean,
  backend: ChangeRequestPageBackend,
  githubConnected: boolean,
  startEpoch: number | undefined,
) {
  // Every Source row left already has a GitHub row of the figure with its path and number.
  const heads = await syncedHeads(
    service,
    { parts: pairableParts(reads), githubConnected: true },
    SYNCED_HEADS_WAIT_MS,
    fresh,
  )
  if (backend.listSnapshot !== undefined) {
    const projects = await backend.projects().catch(() => [])
    seedListSnapshot(service, backend, reads, heads, projects, githubConnected, startEpoch)
  }
  const rows = reads.flatMap((read) => read.rows.map((row) => withSyncedHead(row, heads)))
  const copies = new Map<string, number>()
  for (const { source } of syncedPairs(rows)) {
    const host = source.repository.host.toLowerCase()
    copies.set(host, (copies.get(host) ?? 0) + 1)
  }
  return reads.map(({ host, outcome }) => {
    const taken = copies.get(host.host.toLowerCase()) ?? 0
    const figure: ChangeRequestHostFigure = {
      ...host,
      outcome:
        outcome.ok && taken > 0
          ? {
              ok: true,
              value: { ...outcome.value, count: Math.max(0, outcome.value.count - taken) },
            }
          : outcome,
    }
    return figure
  })
}

/** `fresh` reads past each searched host's cached list (the page's Refresh). */
export async function readReviewFigure(backend: ChangeRequestPageBackend, fresh = false) {
  const startEpoch = backend.listSnapshot?.currentEpoch()
  const hosts = await backend.hosts().catch(() => [])
  // Nothing connected reads nothing: no driver loads and no host is asked.
  if (hosts.length === 0) return NO_FIGURE
  const answer = await backend.service().use(async (service) => {
    const searching = hosts.filter((host) => service.capabilities(host.provider)?.hostWideList)
    const githubConnected = hosts.some((host) => host.provider === 'github')
    const reads = await Promise.all(searching.map((host) => hostCount(service, host, fresh)))
    const figures = await foldedFigures(service, reads, fresh, backend, githubConnected, startEpoch)
    const outcome: ChangeRequestOutcome<readonly ChangeRequestHostFigure[]> = {
      ok: true,
      value: figures,
    }
    return outcome
  })
  const figures = answer.ok
    ? answer.value
    : hosts.map((host) => ({ ...host, outcome: answer }) satisfies ChangeRequestHostFigure)
  const counted = figures.flatMap((figure) => (figure.outcome.ok ? [figure.outcome.value] : []))
  const figure: ChangeRequestReviewFigure = {
    count: counted.reduce((sum, value) => sum + value.count, 0),
    capped: counted.some((value) => value.capped),
    hosts: figures,
  }
  return figure
}
