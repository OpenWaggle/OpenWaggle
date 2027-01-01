import { NO_ISSUE_CAPABILITIES, type IssueSummary } from '@shared/types/issue-tracker'
import { describe, expect, it, vi } from 'vitest'
import type { IssueTrackerDriver } from '../../../ports/issue-tracker-driver'
import {
  type IssuePageBackend,
  issueProjectRepositories,
  listIssuesFromWindow,
} from '../issue-page-api'
import { createIssueTrackerService } from '../issue-tracker-service'

function issue(number: number, updatedAt: string, repository = 'acme/widgets') {
  const summary: IssueSummary = {
    tracker: 'github',
    host: 'github.com',
    repository,
    number,
    url: `https://github.com/${repository}/issues/${number}`,
    title: `Issue ${number}`,
    state: 'open',
    stateReason: null,
    author: null,
    assignees: [],
    labels: [],
    commentCount: 0,
    createdAt: updatedAt,
    updatedAt,
    closedAt: null,
  }
  return summary
}

/** The viewer's own issue, and two other people's in the same repository. */
const MINE = issue(3, '2026-12-03T00:00:00Z')
const OTHERS = issue(5, '2026-12-05T00:00:00Z')
const OLDER = issue(1, '2026-12-01T00:00:00Z')

function harness(
  hostWide: boolean,
  firstRemote: 'github' | 'tanstack-source' = 'github',
  repositoryRows: readonly IssueSummary[] = [OTHERS, MINE, OLDER],
) {
  const listInvolvingViewer = vi.fn(async () => ({
    ok: true as const,
    value: { items: [MINE], nextCursor: 'more' },
  }))
  const list = vi.fn(async () => ({
    ok: true as const,
    value: { items: repositoryRows, nextCursor: null },
  }))
  const driver: IssueTrackerDriver = {
    id: 'github',
    capabilities: {
      ...NO_ISSUE_CAPABILITIES,
      listStates: ['open', 'closed', 'all'],
      hostWideList: hostWide,
    },
    list,
    ...(hostWide ? { listInvolvingViewer } : {}),
    detail: vi.fn(async () => ({
      ok: false as const,
      code: 'not-found' as const,
      message: 'none',
    })),
  }
  const service = createIssueTrackerService({ drivers: [driver] })
  const backend: IssuePageBackend = {
    service: (run) => run(service),
    hosts: async () => [{ tracker: 'github', host: 'github.com' }],
    projects: async () => [
      // A project whose `origin` is on TanStack Source and whose `github` remote is this host.
      ...(firstRemote === 'tanstack-source'
        ? [
            {
              projectPath: '/work/widgets',
              tracker: 'tanstack-source',
              host: 'source.example.test',
              repository: 'acme/widgets',
              canCreate: true,
            },
          ]
        : []),
      {
        projectPath: '/work/widgets',
        tracker: 'github',
        host: 'github.com',
        repository: 'acme/widgets',
        canCreate: true,
      },
      {
        projectPath: '/work/widgets-copy',
        tracker: 'github',
        host: 'GitHub.com',
        repository: 'Acme/Widgets',
        canCreate: true,
      },
    ],
    trackerForHost: async () => 'github',
    linkCreatedIssue: async () => undefined,
  }
  return { backend, list, listInvolvingViewer }
}

async function rowsOf(query: unknown, backend: IssuePageBackend) {
  const answer = await listIssuesFromWindow(query, backend)
  if (!answer.ok) throw new Error(answer.invalid)
  const [part] = answer.value.hosts
  if (part === undefined || !part.outcome.ok) throw new Error('Expected one readable host.')
  return part.outcome.value
}

describe('Issues page list: open projects on a host-wide host', () => {
  it('lists every issue of the open projects repositories in All, not only what involves the viewer', async () => {
    const { backend, list } = harness(true)

    const all = await rowsOf({ view: 'all', state: 'open' }, backend)

    expect(all.items.map((row) => row.number)).toEqual([5, 3, 1])
    // Each issue names its project once, though two projects share the repository.
    expect(all.items.map((row) => row.projectPath)).toEqual([
      '/work/widgets',
      '/work/widgets',
      '/work/widgets',
    ])
    expect(list).toHaveBeenCalledTimes(1)
    // Later pages continue the host's own list.
    expect(all.nextCursor).toBe('more')
  })

  it('reads the repository of a project remote that is not its origin', async () => {
    const { backend, list } = harness(true, 'tanstack-source')

    const all = await rowsOf({ view: 'all', state: 'open' }, backend)

    expect(all.items.map((row) => row.number)).toEqual([5, 3, 1])
    expect(all.items.every((row) => row.projectPath === '/work/widgets')).toBe(true)
    expect(list).toHaveBeenCalledTimes(1)
  })

  it('adds at most one page of repository rows to the first page of All', async () => {
    const many = Array.from({ length: 10 }, (_, index) =>
      issue(100 + index, `2026-12-${String(10 + index).padStart(2, '0')}T00:00:00Z`),
    )
    const { backend } = harness(true, 'github', [...many, MINE])

    const all = await rowsOf({ view: 'all', state: 'open', limit: 4 }, backend)

    // The host's one row, and the 4 newest repository rows it does not hold.
    expect(all.items.map((row) => row.number)).toEqual([109, 108, 107, 106, 3])
    expect(all.nextCursor).toBe('more')
  })

  it('keeps Assigned, Created and Involved to what involves the viewer', async () => {
    const { backend, list, listInvolvingViewer } = harness(true)

    for (const view of ['assigned', 'authored', 'involved']) {
      const rows = await rowsOf({ view, state: 'open' }, backend)
      expect(rows.items.map((row) => row.number)).toEqual([3])
    }
    expect(listInvolvingViewer).toHaveBeenCalledTimes(3)
    expect(list).not.toHaveBeenCalled()
  })

  it('reads the later pages of All from the host list alone', async () => {
    const { backend, list } = harness(true)

    const next = await rowsOf(
      {
        view: 'all',
        state: 'open',
        page: { tracker: 'github', host: 'github.com', cursor: 'more' },
      },
      backend,
    )

    expect(next.items.map((row) => row.number)).toEqual([3])
    expect(list).not.toHaveBeenCalled()
  })

  it('applies the filters to the repositories issues too', async () => {
    const { backend } = harness(true)

    const filtered = await rowsOf(
      { view: 'all', state: 'open', filters: { search: 'Issue 5' } },
      backend,
    )

    expect(filtered.items.map((row) => row.number)).toEqual([5])
  })
})

describe('Issues page list: repositories read', () => {
  it('reads at most 20 distinct repositories, or only the one the filter names', async () => {
    const { backend, list } = harness(true)
    const projects = Array.from({ length: 25 }, (_, index) => ({
      projectPath: `/work/p${index}`,
      tracker: 'github',
      host: 'github.com',
      repository: `acme/repo-${index}`,
      canCreate: true,
    }))
    const many: IssuePageBackend = { ...backend, projects: async () => projects }

    await rowsOf({ view: 'all', state: 'open' }, many)
    expect(list).toHaveBeenCalledTimes(20)

    list.mockClear()
    await rowsOf({ view: 'all', state: 'open', filters: { repositories: ['Acme/Repo-24'] } }, many)
    expect(list).toHaveBeenCalledTimes(1)
  })
})

describe('Issues page list: a host that lists only through projects', () => {
  it('still reads the projects repositories once', async () => {
    const { backend, list } = harness(false)

    const rows = await rowsOf({ view: 'assigned', state: 'open' }, backend)

    expect(rows.items.map((row) => row.number)).toEqual([5, 3, 1])
    expect(list).toHaveBeenCalledTimes(1)
  })
})

describe('the page projects', () => {
  it('keeps every remote of a project, so an origin on TanStack Source does not hide its github remote', () => {
    const projects = issueProjectRepositories([
      {
        projectPath: '/work/widgets',
        repository: {
          provider: 'tanstack-source',
          host: 'source.example.test',
          owner: 'acme',
          repository: 'widgets',
        },
      },
      {
        projectPath: '/work/widgets',
        remoteName: 'github',
        repository: {
          provider: 'github',
          host: 'github.com',
          owner: 'acme',
          repository: 'widgets',
        },
      },
    ])

    expect(projects).toEqual([
      {
        projectPath: '/work/widgets',
        tracker: 'tanstack-source',
        host: 'source.example.test',
        repository: 'acme/widgets',
        canCreate: true,
      },
      {
        projectPath: '/work/widgets',
        tracker: 'github',
        host: 'github.com',
        repository: 'acme/widgets',
        canCreate: false,
      },
    ])
  })
})
