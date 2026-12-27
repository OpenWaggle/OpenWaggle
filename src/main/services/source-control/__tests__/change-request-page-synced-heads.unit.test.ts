import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import type { ChangeRequestListQuery } from '@shared/types/change-request-page'
import type { ChangeRequestOutcome } from '@shared/types/change-request-driver'
import type { ChangeRequestPage } from '@shared/types/change-request-hosted'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readReviewFigure } from '../change-request-page-figure'
import { listChangeRequestsForWindow } from '../change-request-page-list'
import { SYNCED_HEADS_WAIT_MS } from '../change-request-page-synced-heads'
import { pageBackend, row } from './change-request-page-fixtures'
import { fakeDriver, ok } from './change-request-service-fixtures'

/*
 * The heads of TanStack Source rows a GitHub row of the same answer may be synced with (ADR 0109):
 * Source's search names none, so the Host reads them from the repository's open list.
 */

const GITHUB: SourceControlRepositoryIdentity = {
  provider: 'github',
  host: 'github.com',
  owner: 'acme',
  repository: 'widgets',
}
const SOURCE = { ...GITHUB, provider: 'tanstack-source' as const, host: 'source.tanstack.com' }
const LONE = { ...SOURCE, repository: 'gadgets' }
const GITHUB_HOST = { provider: 'github' as const, host: 'github.com' }
const SOURCE_HOST = { provider: 'tanstack-source' as const, host: 'source.tanstack.com' }
const HOSTS = [GITHUB_HOST, SOURCE_HOST]

function drivers(list: () => Promise<ChangeRequestOutcome<ChangeRequestPage>>) {
  const github = fakeDriver(
    {
      listInvolvingViewer: vi.fn(async () =>
        ok({ items: [row(1, GITHUB, { headCommit: 'aaa111' })], nextCursor: null }),
      ),
    },
    { hostWideList: true },
  )
  const searched = [
    row(1, SOURCE, { headCommit: null }),
    row(2, SOURCE, { headCommit: null }),
    row(3, LONE, { headCommit: null }),
  ]
  const source = fakeDriver(
    {
      id: 'tanstack-source',
      listInvolvingViewer: vi.fn(async () => ok({ items: searched, nextCursor: null })),
      list: vi.fn(list),
    },
    { hostWideList: true },
  )
  return { github, source }
}

const openList = async () =>
  ok({
    items: [row(1, SOURCE, { headCommit: 'aaa111' }), row(2, SOURCE, { headCommit: 'bbb222' })],
    nextCursor: null,
  })

async function headsOf(answer: ReturnType<typeof listChangeRequestsForWindow>) {
  const part = (await answer).hosts.find((host) => host.provider === 'tanstack-source')
  return part?.outcome.ok === true ? part.outcome.value.items.map((item) => item.headCommit) : null
}

const QUERY: ChangeRequestListQuery = { view: 'mine', state: 'open', filters: {} }

afterEach(() => {
  vi.useRealTimers()
})

describe('the heads of possible synced copies', () => {
  // Failed against change-request-page-list.ts, which handed Source's search rows on with no head.
  it('reads the head of a Source repository whose rows have a GitHub twin, once', async () => {
    const { github, source } = drivers(openList)
    const { backend } = pageBackend([github, source], { hosts: HOSTS })

    const heads = await headsOf(listChangeRequestsForWindow(QUERY, backend))

    // #2 has no GitHub twin but shares the read; acme/gadgets has none and is not read.
    expect(heads).toEqual(['aaa111', 'bbb222', null])
    expect(source.list).toHaveBeenCalledTimes(1)
    expect(source.list).toHaveBeenCalledWith(
      expect.objectContaining({ target: { repository: SOURCE }, state: 'open' }),
    )
  })

  it('reads nothing when no GitHub host answered', async () => {
    const { source } = drivers(openList)
    const { backend } = pageBackend([source], { hosts: [SOURCE_HOST] })

    expect(await headsOf(listChangeRequestsForWindow(QUERY, backend))).toEqual([null, null, null])
    expect(source.list).not.toHaveBeenCalled()
  })

  it('leaves the heads unknown, and the list whole, when the read fails', async () => {
    const { github, source } = drivers(async () => ({
      ok: false,
      code: 'unknown',
      message: 'Source did not answer.',
    }))
    const { backend } = pageBackend([github, source], { hosts: HOSTS })

    expect(await headsOf(listChangeRequestsForWindow(QUERY, backend))).toEqual([null, null, null])
  })

  // Failed against change-request-page-synced-heads.ts `syncedHeads` without `withinWait`.
  it('waits for a slow read no longer than its limit, then answers without the heads', async () => {
    vi.useFakeTimers()
    const { github, source } = drivers(() => new Promise(() => undefined))
    const { backend } = pageBackend([github, source], { hosts: HOSTS })

    const answer = headsOf(listChangeRequestsForWindow(QUERY, backend))
    await vi.advanceTimersByTimeAsync(SYNCED_HEADS_WAIT_MS)

    expect(await answer).toEqual([null, null, null])
  })
})

describe("the Sidebar's figure of a synced request", () => {
  // Failed against change-request-page-figure.ts, which summed each host's count as it read it.
  it('counts a synced request once, taking it off the Source host', async () => {
    const { github, source } = drivers(openList)
    const { backend } = pageBackend([github, source], { hosts: HOSTS })

    const figure = await readReviewFigure(backend)

    // GitHub #1, and Source #2 and acme/gadgets#3; Source #1 is GitHub #1's copy.
    expect(figure.count).toBe(3)
    expect(figure.hosts.map((host) => host.outcome)).toEqual([
      { ok: true, value: { count: 1, capped: false } },
      { ok: true, value: { count: 2, capped: false } },
    ])
  })

  it('counts both copies when the heads differ', async () => {
    const { github, source } = drivers(async () =>
      ok({ items: [row(1, SOURCE, { headCommit: 'ccc333' })], nextCursor: null }),
    )
    const { backend } = pageBackend([github, source], { hosts: HOSTS })

    expect((await readReviewFigure(backend)).count).toBe(4)
  })
})
