import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import type { ChangeRequestListQuery } from '@shared/types/change-request-page'
import { describe, expect, it, vi } from 'vitest'
import type { ChangeRequestHostListInput } from '../../../ports/change-request-driver'
import { listChangeRequestsFromWindow } from '../change-request-page-api'
import { readReviewFigure } from '../change-request-page-figure'
import { pageBackend, row } from './change-request-page-fixtures'
import { fakeDriver, ok } from './change-request-service-fixtures'

/* The Pull requests page's list and the Sidebar's figure (issue #702, stories 34 to 37). */

const APP: SourceControlRepositoryIdentity = {
  provider: 'github',
  host: 'github.com',
  owner: 'acme',
  repository: 'app',
}
const WEB = { ...APP, repository: 'web' }
const GHE = { provider: 'github' as const, host: 'ghe.acme.io' }
const LAB: SourceControlRepositoryIdentity = {
  provider: 'gitlab',
  host: 'gitlab.com',
  owner: 'group',
  repository: 'tool',
}

const ROWS = [
  row(1, APP, { labels: [{ name: 'bug' }], author: 'mona', checksState: 'failing' }),
  row(2, WEB, {
    labels: [{ name: 'Bug' }, { name: 'ui' }],
    author: 'Mona',
    checksState: 'failing',
  }),
  row(3, APP, { labels: [], author: 'mona', checksState: 'failing' }),
  row(4, APP, { labels: [{ name: 'bug' }], author: 'hubot', checksState: 'passing' }),
]

function githubDriver() {
  const listInvolvingViewer = vi.fn(async (input: ChangeRequestHostListInput) =>
    input.target.host === GHE.host
      ? {
          ok: false as const,
          code: 'rate-limited' as const,
          message: 'GitHub asks to wait.',
          retryAt: 1_000,
        }
      : ok({ items: ROWS, nextCursor: 'next', totalCount: 12 }),
  )
  const driver = fakeDriver(
    { listInvolvingViewer },
    {
      listStates: ['open', 'closed', 'merged', 'all'],
      hostWideList: true,
      hostListFilters: ['repositories', 'draft'],
    },
  )
  return { driver, listInvolvingViewer }
}

function query(overrides: Partial<ChangeRequestListQuery> = {}) {
  const value: ChangeRequestListQuery = {
    view: 'review-requested',
    state: 'open',
    filters: {},
    ...overrides,
  }
  return value
}

describe('the Pull requests page list', () => {
  it('says what each host can list, and nothing for a host with no driver', async () => {
    const { driver } = githubDriver()
    const { backend } = pageBackend([driver], {
      hosts: [
        { provider: 'github', host: 'github.com' },
        { provider: 'gitlab', host: 'gitlab.com' },
      ],
    })

    const answer = await listChangeRequestsFromWindow(query(), backend)

    expect(answer).toMatchObject({
      ok: true,
      value: {
        hosts: [
          {
            host: 'github.com',
            capabilities: {
              listStates: ['open', 'closed', 'merged', 'all'],
              hostWideList: true,
              hostListFilters: ['repositories', 'draft'],
            },
          },
          { host: 'gitlab.com', capabilities: null },
        ],
      },
    })
  })

  it('lists every host, and a host that fails leaves the others', async () => {
    const { driver } = githubDriver()
    const { backend } = pageBackend([driver], {
      hosts: [{ provider: 'github', host: 'github.com' }, GHE],
    })

    const answer = await listChangeRequestsFromWindow(query(), backend)

    expect(answer).toMatchObject({
      ok: true,
      value: {
        hosts: [
          {
            host: 'github.com',
            scope: 'host',
            outcome: { ok: true, value: { nextCursor: 'next' } },
          },
          { host: 'ghe.acme.io', outcome: { ok: false, code: 'rate-limited', retryAt: 1_000 } },
        ],
      },
    })
  })

  it('pushes the filters the driver applies and applies the rest itself', async () => {
    const { driver, listInvolvingViewer } = githubDriver()
    const projects = [
      { projectPath: '/work/app', repository: APP },
      { projectPath: '/work/web', repository: WEB },
    ]
    const { backend } = pageBackend([driver], { projects })

    const answer = await listChangeRequestsFromWindow(
      query({
        view: 'mine',
        filters: {
          projectPaths: ['/work/app', '/work/web'],
          draft: false,
          labels: ['BUG', 'ui'],
          author: 'mona',
          checks: 'failing',
        },
      }),
      backend,
    )

    expect(listInvolvingViewer).toHaveBeenCalledWith(
      expect.objectContaining({
        involvement: 'mine',
        filters: { repositories: ['acme/app', 'acme/web'], draft: false },
      }),
    )
    const part = answer.ok ? answer.value.hosts[0]?.outcome : null
    expect(part?.ok ? part.value.items.map((item) => item.number) : part).toEqual([2])
  })

  it('reads only the paged host, after its cursor', async () => {
    const { driver, listInvolvingViewer } = githubDriver()
    const { backend } = pageBackend([driver], {
      hosts: [{ provider: 'github', host: 'github.com' }, GHE],
    })

    const answer = await listChangeRequestsFromWindow(
      query({ page: { host: 'github.com', cursor: 'next' } }),
      backend,
    )

    expect(answer.ok ? answer.value.hosts.map((part) => part.host) : answer).toEqual(['github.com'])
    expect(listInvolvingViewer).toHaveBeenCalledWith(expect.objectContaining({ cursor: 'next' }))
  })

  it("lists a host that cannot search through the person's projects, and keeps theirs", async () => {
    const gitlab = fakeDriver({
      id: 'gitlab',
      viewer: vi.fn(async () => ok({ login: 'mona' })),
      list: vi.fn(async () =>
        ok({
          items: [row(5, LAB, { author: 'mona' }), row(6, LAB, { author: 'hubot' })],
          nextCursor: null,
        }),
      ),
    })
    const { backend } = pageBackend([gitlab], {
      hosts: [{ provider: 'gitlab', host: 'gitlab.com' }],
      projects: [{ projectPath: '/work/tool', repository: LAB }],
    })

    const mine = await listChangeRequestsFromWindow(query({ view: 'mine' }), backend)
    const review = await listChangeRequestsFromWindow(query(), backend)

    const part = mine.ok ? mine.value.hosts[0] : null
    expect(part?.scope).toBe('projects')
    expect(part?.outcome.ok ? part.outcome.value.items.map((item) => item.number) : part).toEqual([
      5,
    ])
    expect(review).toMatchObject({
      ok: true,
      value: { hosts: [{ outcome: { ok: false, code: 'unsupported' } }] },
    })
  })

  it('refuses a filter value that could add a search qualifier of its own', async () => {
    const { backend } = pageBackend([githubDriver().driver])

    const answer = await listChangeRequestsFromWindow(
      query({ filters: { author: 'mona is:merged' } }),
      backend,
    )

    expect(answer).toMatchObject({ ok: false })
  })

  // Regression guard (#702): filtering by a project whose origin is on another host includes its
  // GitHub remote, and rows record whether the match came from origin so synced-row preference
  // stays anchored to origin.
  it('filters by project across non-origin remotes and marks origin vs secondary matches', async () => {
    const { driver, listInvolvingViewer } = githubDriver()
    const sourceApp: SourceControlRepositoryIdentity = {
      provider: 'tanstack-source',
      host: 'source.tanstack.com',
      owner: 'acme',
      repository: 'app',
    }
    const projects = [
      { projectPath: '/work/app', repository: sourceApp, remoteName: 'origin' },
      { projectPath: '/work/app', repository: APP, remoteName: 'github' },
      { projectPath: '/work/web', repository: WEB, remoteName: 'origin' },
    ]
    const { backend } = pageBackend([driver], { projects })

    const answer = await listChangeRequestsFromWindow(
      query({ view: 'mine', filters: { projectPaths: ['/work/app', '/work/web'] } }),
      backend,
    )

    expect(listInvolvingViewer).toHaveBeenCalledWith(
      expect.objectContaining({
        filters: { repositories: ['acme/app', 'acme/web'] },
      }),
    )
    const part = answer.ok ? answer.value.hosts[0]?.outcome : null
    expect(part?.ok ? part.value.items.slice(0, 2) : part).toMatchObject([
      { number: 1, projectPath: '/work/app', projectMatchedByOrigin: false },
      { number: 2, projectPath: '/work/web', projectMatchedByOrigin: true },
    ])
  })
})

describe("the Sidebar's figure", () => {
  it("sums the hosts' totals and leaves out a host that failed", async () => {
    const { driver } = githubDriver()
    const { backend } = pageBackend([driver], {
      hosts: [{ provider: 'github', host: 'github.com' }, GHE],
    })

    const figure = await readReviewFigure(backend)

    expect(figure).toMatchObject({
      count: 12,
      capped: false,
      hosts: [{ host: 'github.com' }, { host: 'ghe.acme.io', outcome: { ok: false } }],
    })
  })

  it('counts one page and says "at least" when the host gives no total', async () => {
    const driver = fakeDriver(
      { listInvolvingViewer: vi.fn(async () => ok({ items: ROWS, nextCursor: 'more' })) },
      { hostWideList: true },
    )
    const { backend } = pageBackend([driver])

    await expect(readReviewFigure(backend)).resolves.toMatchObject({ count: 4, capped: true })
  })
})
