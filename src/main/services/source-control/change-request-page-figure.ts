import type { ChangeRequestOutcome } from '@shared/types/change-request-driver'
import type { ChangeRequestSummary } from '@shared/types/change-request-hosted'
import type {
  ChangeRequestHostFigure,
  ChangeRequestReviewFigure,
} from '@shared/types/change-request-page'
import type { ChangeRequestPageBackend, ChangeRequestPageHost } from './change-request-page-backend'
import { syncedPairs } from '@shared/utils/synced-change-requests'
import { syncedHeads, withSyncedHead } from './change-request-page-synced-heads'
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
 * among the rows each host's figure read.
 */

const NO_FIGURE: ChangeRequestReviewFigure = { count: 0, capped: false, hosts: [] }

/** Rows one host's figure reads when its search gives no total. */
export const REVIEW_FIGURE_LIMIT = 20

type HostCount = ChangeRequestHostFigure['outcome']

interface HostRead {
  readonly host: ChangeRequestPageHost
  readonly outcome: HostCount
  /** The rows the count read, for finding synced pairs. */
  readonly rows: readonly ChangeRequestSummary[]
}

async function hostCount(service: ChangeRequestService, host: ChangeRequestPageHost) {
  const page = await service.listInvolvingViewer({
    target: { provider: host.provider, host: host.host },
    involvement: 'review-requested',
    state: 'open',
    limit: REVIEW_FIGURE_LIMIT,
  })
  if (!page.ok) {
    const failed: HostRead = { host, outcome: page, rows: [] }
    return failed
  }
  const { totalCount, items, nextCursor } = page.value
  const outcome: HostCount =
    totalCount === undefined
      ? { ok: true, value: { count: items.length, capped: nextCursor !== null } }
      : { ok: true, value: { count: totalCount, capped: false } }
  const read: HostRead = { host, outcome, rows: items }
  return read
}

/** Each host's figure, with the Source copies of GitHub rows it also counted taken off. */
async function foldedFigures(service: ChangeRequestService, reads: readonly HostRead[]) {
  const parts = reads.map((read) => ({ provider: read.host.provider, rows: read.rows }))
  const githubConnected = reads.some((read) => read.host.provider === 'github')
  const heads = await syncedHeads(service, { parts, githubConnected })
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

/** `fresh` drops each searched host's cached lists first (the page's Refresh). */
export async function readReviewFigure(backend: ChangeRequestPageBackend, fresh = false) {
  const hosts = await backend.hosts().catch(() => [])
  // Nothing connected reads nothing: no driver loads and no host is asked.
  if (hosts.length === 0) return NO_FIGURE
  const answer = await backend.service().use(async (service) => {
    const searching = hosts.filter((host) => service.capabilities(host.provider)?.hostWideList)
    if (fresh) for (const host of searching) service.forgetHostLists(host.provider, host.host)
    const reads = await Promise.all(searching.map((host) => hostCount(service, host)))
    const figures = await foldedFigures(service, reads)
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
