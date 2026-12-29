import type { ChangeRequestListQuery } from '@shared/types/change-request-page'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { listChangeRequestsForWindow } from '../change-request-page-list'
import {
  SYNCED_HEADS_PARALLEL,
  SYNCED_HEADS_REPOSITORY_LIMIT,
  SYNCED_HEADS_WAIT_MS,
} from '../change-request-page-synced-heads'
import { CHANGE_REQUEST_LIST_LIMIT } from '../change-request-list-limit'
import { pageBackend, row } from './change-request-page-fixtures'
import { ok } from './change-request-service-fixtures'
import {
  HOSTS,
  LONE,
  QUERY,
  SOURCE,
  SOURCE_HOST,
  githubDriver,
  headsOf,
  openList,
  sourceDriver,
} from './change-request-page-synced-fixtures'

/*
 * The heads of TanStack Source rows that may be a GitHub row's synced copy (ADR 0109): Source's
 * search names none, so while a GitHub host is connected the Host reads them from each
 * repository's open list.
 */

afterEach(() => {
  vi.useRealTimers()
})

describe('the heads of possible synced copies', () => {
  // Failed against change-request-page-list.ts, which handed Source's search rows on with no head.
  it("reads each Source repository's open list once, and fills its rows' heads", async () => {
    const source = sourceDriver(openList)
    const { backend } = pageBackend([githubDriver(), source], { hosts: HOSTS })

    expect(await headsOf(listChangeRequestsForWindow(QUERY, backend))).toEqual([
      'aaa111',
      'bbb222',
      'ccc333',
    ])
    expect(source.list).toHaveBeenCalledTimes(2)
    expect(source.list).toHaveBeenCalledWith(
      expect.objectContaining({
        target: { repository: SOURCE },
        state: 'open',
        limit: CHANGE_REQUEST_LIST_LIMIT,
      }),
    )
  })

  // Failed against change-request-page-synced-heads.ts `repositoriesToRead` reading only for a
  // GitHub twin in the same answer: a view GitHub lists nothing in (asked for review on Source
  // only, or a Source-only view) kept null heads, so the window could not pair the row with
  // GitHub's copy from another view.
  it('reads them in a view where GitHub lists nothing', async () => {
    const source = sourceDriver(openList)
    const { backend } = pageBackend([githubDriver([]), source], { hosts: HOSTS })

    expect(await headsOf(listChangeRequestsForWindow(QUERY, backend))).toEqual([
      'aaa111',
      'bbb222',
      'ccc333',
    ])
  })

  // Failed against change-request-page-list.ts deciding from the hosts of the read: a next page
  // reads one host, so a Source page never had a GitHub host beside it.
  it("reads them for a next page of Source's rows, read alone", async () => {
    const source = sourceDriver(openList)
    const { backend } = pageBackend([githubDriver(), source], { hosts: HOSTS })
    const query: ChangeRequestListQuery = { ...QUERY, page: { host: SOURCE.host, cursor: 'p2' } }

    const answer = await listChangeRequestsForWindow(query, backend)

    expect(answer.hosts.map((part) => part.host)).toEqual([SOURCE.host])
    expect(await headsOf(Promise.resolve(answer))).toEqual(['aaa111', 'bbb222', 'ccc333'])
  })

  it('reads nothing while no GitHub host is connected, or the filter keeps none', async () => {
    const source = sourceDriver(openList)
    const alone = pageBackend([source], { hosts: [SOURCE_HOST] }).backend
    const filtered = pageBackend([githubDriver(), source], { hosts: HOSTS }).backend
    const sourceOnly: ChangeRequestListQuery = { ...QUERY, filters: { hosts: [SOURCE.host] } }

    expect(await headsOf(listChangeRequestsForWindow(QUERY, alone))).toEqual([null, null, null])
    expect(await headsOf(listChangeRequestsForWindow(sourceOnly, filtered))).toEqual([
      null,
      null,
      null,
    ])
    expect(source.list).not.toHaveBeenCalled()
  })

  it('reads them while the GitHub host fails, since its rows may be read again', async () => {
    const source = sourceDriver(openList)
    const { backend } = pageBackend([githubDriver('failed'), source], { hosts: HOSTS })

    expect(await headsOf(listChangeRequestsForWindow(QUERY, backend))).toEqual([
      'aaa111',
      'bbb222',
      'ccc333',
    ])
  })

  it('leaves the heads unknown, and the list whole, when the read fails', async () => {
    const source = sourceDriver(async () => ({
      ok: false,
      code: 'unknown',
      message: 'Source did not answer.',
    }))
    const { backend } = pageBackend([githubDriver(), source], { hosts: HOSTS })

    expect(await headsOf(listChangeRequestsForWindow(QUERY, backend))).toEqual([null, null, null])
  })

  // Failed against change-request-page-synced-heads.ts `readInTurns` reading every repository at
  // once, with no limit per answer.
  it('reads at most 10 repositories for an answer, 4 at a time', async () => {
    let reading = 0
    let most = 0
    const source = sourceDriver(
      async (input) => {
        reading += 1
        most = Math.max(most, reading)
        await new Promise((resolve) => setTimeout(resolve, 5))
        reading -= 1
        const repository = input.target.repository
        return ok({ items: [row(1, repository, { headCommit: 'aaa111' })], nextCursor: null })
      },
      Array.from({ length: 12 }, (_, index) =>
        row(1, { ...SOURCE, repository: `widget-${String(index)}` }, { headCommit: null }),
      ),
    )
    const { backend } = pageBackend([githubDriver(), source], { hosts: HOSTS })

    const heads = await headsOf(listChangeRequestsForWindow(QUERY, backend))

    expect(source.list).toHaveBeenCalledTimes(SYNCED_HEADS_REPOSITORY_LIMIT)
    expect(most).toBe(SYNCED_HEADS_PARALLEL)
    expect(heads).toEqual([...Array<string>(10).fill('aaa111'), null, null])
  })

  // Failed against change-request-page-synced-heads.ts `syncedHeads` without its wait.
  it('waits for a slow read no longer than its limit, then answers without the heads', async () => {
    vi.useFakeTimers()
    const source = sourceDriver(() => new Promise(() => undefined))
    const { backend } = pageBackend([githubDriver(), source], { hosts: HOSTS })

    const answer = headsOf(listChangeRequestsForWindow(QUERY, backend))
    await vi.advanceTimersByTimeAsync(SYNCED_HEADS_WAIT_MS)

    expect(await answer).toEqual([null, null, null])
  })

  // Failed against change-request-page-synced-heads.ts answering a timed-out read's heads as
  // none, even for the repositories read before the wait ended.
  it("answers with the heads read before the wait ends, and a late read folds a list in the cache's 10 s", async () => {
    vi.useFakeTimers()
    const source = sourceDriver(async (input) => {
      const late = input.target.repository.repository === LONE.repository
      await new Promise((resolve) => setTimeout(resolve, late ? SYNCED_HEADS_WAIT_MS + 500 : 10))
      return openList(input)
    })
    const { backend } = pageBackend([githubDriver(), source], { hosts: HOSTS, ttlMs: 10_000 })

    const first = headsOf(listChangeRequestsForWindow(QUERY, backend))
    await vi.advanceTimersByTimeAsync(SYNCED_HEADS_WAIT_MS)
    expect(await first).toEqual(['aaa111', 'bbb222', null])

    await vi.advanceTimersByTimeAsync(1_000)
    const second = headsOf(listChangeRequestsForWindow(QUERY, backend))
    await vi.advanceTimersByTimeAsync(0)

    expect(await second).toEqual(['aaa111', 'bbb222', 'ccc333'])
    expect(source.list).toHaveBeenCalledTimes(2)
  })

  // Failed against change-request-page-synced-heads.ts `readInTurns` without `!ended()`: a reader
  // whose read answered after the wait took the next repository, a read nobody would use.
  it('starts no read once the wait has ended', async () => {
    vi.useFakeTimers()
    const slow = SYNCED_HEADS_WAIT_MS + 100
    const source = sourceDriver(
      async (input) => {
        await new Promise((resolve) => setTimeout(resolve, slow))
        return openList(input)
      },
      Array.from({ length: 6 }, (_, index) =>
        row(1, { ...SOURCE, repository: `widget-${String(index)}` }, { headCommit: null }),
      ),
    )
    const { backend } = pageBackend([githubDriver(), source], { hosts: HOSTS })

    const answer = headsOf(listChangeRequestsForWindow(QUERY, backend))
    await vi.advanceTimersByTimeAsync(slow * 3)

    expect(await answer).toEqual(Array<null>(6).fill(null))
    expect(source.list).toHaveBeenCalledTimes(SYNCED_HEADS_PARALLEL)
  })

  // Failed against change-request-page-synced-heads.ts without forwarding `fresh` to `service.list`:
  // the page's Refresh took the heads from the repository lists the service had cached.
  it("reads the heads again on the page's Refresh", async () => {
    const source = sourceDriver(openList)
    const { backend } = pageBackend([githubDriver(), source], { hosts: HOSTS, ttlMs: 10_000 })

    await listChangeRequestsForWindow(QUERY, backend)
    await listChangeRequestsForWindow(QUERY, backend)
    expect(source.list).toHaveBeenCalledTimes(2)

    await listChangeRequestsForWindow(QUERY, backend, true)
    expect(source.list).toHaveBeenCalledTimes(4)
  })

  // Failed against change-request-page-synced-heads.ts `repositoriesToRead` without either half of
  // its condition: a row that has a head, or a closed row, cannot need one.
  it('reads nothing for a row that has a head, or a closed row', async () => {
    const source = sourceDriver(openList, [
      row(1, SOURCE, { headCommit: 'aaa111' }),
      row(3, LONE, { headCommit: null, state: 'closed' }),
    ])
    const { backend } = pageBackend([githubDriver(), source], { hosts: HOSTS })

    expect(await headsOf(listChangeRequestsForWindow(QUERY, backend))).toEqual(['aaa111', null])
    expect(source.list).not.toHaveBeenCalled()
  })

  // Failed against change-request-service-cache.ts `settledOutcome` without its catch: a driver
  // that threw rejected the whole list.
  it('leaves the heads unknown, and the list whole, when the driver throws', async () => {
    const source = sourceDriver(async () => {
      throw new Error('Source closed the connection.')
    })
    const { backend } = pageBackend([githubDriver(), source], { hosts: HOSTS })

    const answer = await listChangeRequestsForWindow(QUERY, backend)

    expect(answer.hosts.map((part) => part.outcome.ok)).toEqual([true, true])
    expect(await headsOf(Promise.resolve(answer))).toEqual([null, null, null])
  })
})
