import type { ChangeRequestOutcome } from '@shared/types/change-request-driver'
import type {
  ChangeRequestHostFigure,
  ChangeRequestReviewFigure,
} from '@shared/types/change-request-page'
import type { ChangeRequestPageBackend, ChangeRequestPageHost } from './change-request-page-backend'
import type { ChangeRequestService } from './change-request-service'

/*
 * The Sidebar's figure (issue #702, story 34): open requests waiting on the person's review, one
 * small search per host that can search the host. The count is the search's own total when the
 * host gives one, otherwise the rows of one page, "20+" past it. The service caches each host's
 * answer as it caches any list, so the figure read at startup and on every change costs at most
 * one search per host per cache lifetime.
 */

const NO_FIGURE: ChangeRequestReviewFigure = { count: 0, capped: false, hosts: [] }

/** Rows one host's figure reads when its search gives no total. */
export const REVIEW_FIGURE_LIMIT = 20

type HostCount = ChangeRequestHostFigure['outcome']

async function hostCount(service: ChangeRequestService, host: ChangeRequestPageHost) {
  const page = await service.listInvolvingViewer({
    target: { provider: host.provider, host: host.host },
    involvement: 'review-requested',
    state: 'open',
    limit: REVIEW_FIGURE_LIMIT,
  })
  if (!page.ok) return page
  const { totalCount, items, nextCursor } = page.value
  const outcome: HostCount =
    totalCount === undefined
      ? { ok: true, value: { count: items.length, capped: nextCursor !== null } }
      : { ok: true, value: { count: totalCount, capped: false } }
  return outcome
}

/** `fresh` drops each searched host's cached lists first (the page's Refresh). */
export async function readReviewFigure(backend: ChangeRequestPageBackend, fresh = false) {
  const hosts = await backend.hosts().catch(() => [])
  // Nothing connected reads nothing: no driver loads and no host is asked.
  if (hosts.length === 0) return NO_FIGURE
  const answer = await backend.service().use(async (service) => {
    const searching = hosts.filter((host) => service.capabilities(host.provider)?.hostWideList)
    if (fresh) for (const host of searching) service.forgetHostLists(host.provider, host.host)
    const figures = await Promise.all(
      searching.map(async (host) => {
        const figure: ChangeRequestHostFigure = {
          ...host,
          outcome: await hostCount(service, host),
        }
        return figure
      }),
    )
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
