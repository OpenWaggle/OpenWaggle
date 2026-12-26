import type {
  ChangeRequestHostFigure,
  ChangeRequestReviewFigure,
} from '@shared/types/change-request-page'

/**
 * The figure `next` answers, with each host that failed now but answered before counted as it was
 * then: one host's failed read neither drops its requests from the Sidebar's number nor hides it.
 * The failure stays on the host's part, and the number keeps its last value until the host answers.
 */
export function figureKeepingLastCounts(
  previous: ChangeRequestReviewFigure | undefined,
  next: ChangeRequestReviewFigure,
) {
  const before = new Map(previous?.hosts.map((host) => [host.host, host.outcome]))
  const kept = next.hosts.flatMap((host) => {
    const last = before.get(host.host)
    return !host.outcome.ok && last?.ok === true ? [last.value] : []
  })
  // Nothing to keep: the Host's own sum stands.
  if (kept.length === 0) return next
  const hosts: readonly ChangeRequestHostFigure[] = next.hosts
  const figure: ChangeRequestReviewFigure = {
    count: next.count + kept.reduce((sum, value) => sum + value.count, 0),
    capped: next.capped || kept.some((value) => value.capped),
    hosts,
  }
  return figure
}
