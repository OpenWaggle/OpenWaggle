import { describe, expect, it } from 'vitest'
import { readReviewFigure } from '../change-request-page-figure'
import { pageBackend, row } from './change-request-page-fixtures'
import { ok } from './change-request-service-fixtures'
import {
  GITHUB_HOST,
  HOSTS,
  SOURCE,
  githubDriver,
  openList,
  sourceDriver,
} from './change-request-page-synced-fixtures'

/* The Sidebar's figure counts a request synced between GitHub and TanStack Source once (ADR 0109). */

describe("the Sidebar's figure of a synced request", () => {
  // Failed against change-request-page-figure.ts, which summed each host's count as it read it.
  it('counts a synced request once, taking it off the Source host', async () => {
    const { backend } = pageBackend([githubDriver(), sourceDriver(openList)], { hosts: HOSTS })

    const figure = await readReviewFigure(backend)

    // GitHub #1, and Source #2 and acme/gadgets#3; Source #1 is GitHub #1's copy.
    expect(figure.count).toBe(3)
    expect(figure.hosts.map((host) => host.outcome)).toEqual([
      { ok: true, value: { count: 1, capped: false } },
      { ok: true, value: { count: 2, capped: false } },
    ])
  })

  it('counts both copies when the heads differ', async () => {
    const source = sourceDriver(async () =>
      ok({ items: [row(1, SOURCE, { headCommit: 'ddd444' })], nextCursor: null }),
    )
    const { backend } = pageBackend([githubDriver(), source], { hosts: HOSTS })

    expect((await readReviewFigure(backend)).count).toBe(4)
  })

  it('keeps the Source count whole while GitHub fails, with no GitHub row to pair', async () => {
    const { backend } = pageBackend([githubDriver('failed'), sourceDriver(openList)], {
      hosts: HOSTS,
    })

    const figure = await readReviewFigure(backend)

    expect(figure.hosts.map((host) => host.outcome.ok)).toEqual([false, true])
    expect(figure.count).toBe(3)
  })

  // Pins `foldedFigures` matching the Source host by the row's host string: a host with a port
  // names its rows with the same port, so the pair comes off that host's count.
  it('takes the pair off a Source host that has a port', async () => {
    const onPort = { ...SOURCE, host: 'source.example.test:8443' }
    const source = sourceDriver(
      async () => ok({ items: [row(1, onPort, { headCommit: 'aaa111' })], nextCursor: null }),
      [row(1, onPort, { headCommit: null }), row(2, onPort, { headCommit: null })],
    )
    const { backend } = pageBackend([githubDriver(), source], {
      hosts: [GITHUB_HOST, { provider: 'tanstack-source', host: onPort.host }],
    })

    const figure = await readReviewFigure(backend)

    expect(figure.count).toBe(2)
    expect(figure.hosts[1]?.outcome).toEqual({ ok: true, value: { count: 1, capped: false } })
  })
})
