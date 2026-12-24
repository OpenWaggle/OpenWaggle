import type {
  ChangeRequestHostFigure,
  ChangeRequestReviewFigure,
} from '@shared/types/change-request-page'
import { describe, expect, it } from 'vitest'
import { figureKeepingLastCounts } from '../change-request-figure-counts'

function counted(host: string, count: number, capped = false) {
  const part: ChangeRequestHostFigure = {
    provider: 'github',
    host,
    outcome: { ok: true, value: { count, capped } },
  }
  return part
}

function failed(host: string) {
  const part: ChangeRequestHostFigure = {
    provider: 'gitlab',
    host,
    outcome: { ok: false, code: 'rate-limited', message: 'Too many requests.' },
  }
  return part
}

function figure(...hosts: ChangeRequestHostFigure[]) {
  const value: ChangeRequestReviewFigure = {
    count: hosts.reduce((sum, host) => sum + (host.outcome.ok ? host.outcome.value.count : 0), 0),
    capped: hosts.some((host) => host.outcome.ok && host.outcome.value.capped),
    hosts,
  }
  return value
}

describe('figureKeepingLastCounts', () => {
  it('counts a host that failed now as it answered before, and keeps its failure', () => {
    const next = figure(counted('github.com', 2), failed('gitlab.com'))

    const kept = figureKeepingLastCounts(
      figure(counted('github.com', 1), counted('gitlab.com', 3, true)),
      next,
    )

    expect(kept).toEqual({ count: 5, capped: true, hosts: next.hosts })
  })

  it('answers the figure as read when there was none before, or the host never answered', () => {
    const next = figure(counted('github.com', 2), failed('gitlab.com'))

    expect(figureKeepingLastCounts(undefined, next)).toEqual(next)
    expect(figureKeepingLastCounts(figure(failed('gitlab.com')), next)).toEqual(next)
  })
})
