import { afterEach, describe, expect, it, vi } from 'vitest'
import { readReviewFigure } from '../change-request-page-figure'
import { SYNCED_HEADS_WAIT_MS } from '../change-request-page-synced-heads'
import { pageBackend, row } from './change-request-page-fixtures'
import { ok } from './change-request-service-fixtures'
import {
  GITHUB,
  GITHUB_HOST,
  HOSTS,
  LONE,
  SOURCE,
  githubDriver,
  openList,
  sourceDriver,
} from './change-request-page-synced-fixtures'

/* The Sidebar's figure counts a request synced between GitHub and TanStack Source once (ADR 0109). */

afterEach(() => {
  vi.useRealTimers()
})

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

  // Failed against change-request-page-figure.ts reading heads while a GitHub host was connected:
  // with GitHub failing, the figure still read Source's lists, whose heads it could not use.
  it('keeps the Source count whole, and reads no heads, while GitHub fails', async () => {
    const source = sourceDriver(openList)
    const { backend } = pageBackend([githubDriver('failed'), source], { hosts: HOSTS })

    const figure = await readReviewFigure(backend)

    expect(figure.hosts.map((host) => host.outcome.ok)).toEqual([false, true])
    expect(figure.count).toBe(3)
    expect(source.list).not.toHaveBeenCalled()
  })

  // Failed against change-request-page-figure.ts handing `syncedHeads` every Source row: a
  // repository with no GitHub row among the figure's rows was read for nothing.
  it('reads no heads of a Source repository with no GitHub row among its rows', async () => {
    const source = sourceDriver(openList)
    const { backend } = pageBackend([githubDriver(), source], { hosts: HOSTS })

    await readReviewFigure(backend)

    expect(source.list).toHaveBeenCalledTimes(1)
    expect(source.list).toHaveBeenCalledWith(
      expect.objectContaining({ target: { repository: SOURCE } }),
    )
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

  // Failed against change-request-page-figure.ts awaiting every head read: a Source repository
  // slower than the wait held the Sidebar's number back with it.
  it('answers after the wait with the heads read by then, folding only those pairs', async () => {
    vi.useFakeTimers()
    const github = githubDriver([
      row(1, GITHUB, { headCommit: 'aaa111' }),
      row(3, { ...GITHUB, repository: LONE.repository }, { headCommit: 'ccc333' }),
    ])
    const source = sourceDriver(async (input) => {
      const late = input.target.repository.repository === LONE.repository
      await new Promise((resolve) => setTimeout(resolve, late ? SYNCED_HEADS_WAIT_MS + 500 : 10))
      return openList(input)
    })
    const { backend } = pageBackend([github, source], { hosts: HOSTS })

    const figure = readReviewFigure(backend)
    await vi.advanceTimersByTimeAsync(SYNCED_HEADS_WAIT_MS)

    // GitHub #1 and #3, and Source #2 and acme/gadgets#3: only acme/widgets#1's head came in time.
    expect((await figure).hosts.map((host) => host.outcome)).toEqual([
      { ok: true, value: { count: 2, capped: false } },
      { ok: true, value: { count: 2, capped: false } },
    ])
    expect(source.list).toHaveBeenCalledTimes(2)
  })
})
