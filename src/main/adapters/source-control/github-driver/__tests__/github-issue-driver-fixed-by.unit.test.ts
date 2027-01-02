import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'
import type { GithubSession } from '../github-driver-context'
import { readGithubIssueDetail } from '../github-issue-driver-reads'

const TARGET = {
  tracker: 'github',
  host: 'github.com',
  owner: 'acme',
  repository: 'widgets',
  number: 42,
} as const

const SAMPLE_NODE = {
  number: 42,
  url: 'https://github.com/acme/widgets/issues/42',
  title: 'Fix widget alignment',
  state: 'OPEN',
  stateReason: null,
  createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-02T00:00:00Z',
  closedAt: null,
  author: { login: 'mona', name: 'Mona', avatarUrl: null },
  assignees: { nodes: [] },
  labels: { nodes: [] },
  comments: { totalCount: 0 },
}

function fakeSession(query: (req: { readonly name: string }) => Promise<unknown>) {
  return fromPartial<GithubSession>({
    host: 'github.com',
    credential: { host: 'github.com', account: 'mona' },
    query: vi.fn(query),
  })
}

describe('GitHub issue detail "Fixed by"', () => {
  const detailNode = {
    ...SAMPLE_NODE,
    body: 'Full body',
    locked: false,
    reactionGroups: [],
  }

  function pull(
    number: number,
    state: 'OPEN' | 'CLOSED' | 'MERGED',
    flags: { readonly isDraft?: boolean; readonly merged?: boolean } = {},
  ) {
    return {
      url: `https://github.com/acme/widgets/pull/${number}`,
      number,
      title: `Pull request ${number}`,
      state,
      isDraft: flags.isDraft ?? false,
      merged: flags.merged ?? false,
    }
  }

  function sessionWith(fixedBy: () => unknown) {
    return fakeSession(async ({ name }) => {
      if (name === 'IssueFixedBy') return fixedBy()
      return { ok: true as const, value: { repository: { issue: detailNode } } }
    })
  }

  function references(nodes: readonly unknown[] | null) {
    return {
      ok: true as const,
      value: {
        repository: {
          issue: { closedByPullRequestsReferences: nodes === null ? null : { nodes } },
        },
      },
    }
  }

  // The issue watch reads the detail every two minutes with `background`: one request, not two.
  it('asks nothing more for a background read, which never shows the link', async () => {
    const fixedBy = vi.fn(() => references([pull(5, 'OPEN')]))
    const session = sessionWith(fixedBy)

    const detail = await readGithubIssueDetail(session, { ...TARGET, background: true })

    expect(detail.ok).toBe(true)
    expect(fixedBy).not.toHaveBeenCalled()
    expect(session.query).toHaveBeenCalledTimes(1)
  })

  it('reads the referencing pull requests in a second query and maps their states', async () => {
    const session = sessionWith(() =>
      references([
        pull(1, 'MERGED', { merged: true }),
        pull(2, 'CLOSED'),
        pull(3, 'OPEN'),
        pull(4, 'OPEN', { isDraft: true }),
        null,
      ]),
    )
    const detail = await readGithubIssueDetail(session, TARGET)
    expect(detail.ok && detail.value.fixedBy?.map((entry) => [entry.number, entry.state])).toEqual([
      [4, 'draft'],
      [3, 'open'],
      [2, 'closed'],
      [1, 'merged'],
    ])
    expect(detail.ok && detail.value.fixedBy?.[3]).toEqual({
      url: 'https://github.com/acme/widgets/pull/1',
      number: 1,
      title: 'Pull request 1',
      state: 'merged',
    })
    expect(session.query).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'IssueFixedBy',
        query: expect.stringContaining(
          'closedByPullRequestsReferences(first: 5, includeClosedPrs: true)',
        ),
      }),
    )
  })

  it('keeps at most five', async () => {
    const session = sessionWith(() =>
      references([1, 2, 3, 4, 5, 6, 7].map((number) => pull(number, 'OPEN'))),
    )
    const detail = await readGithubIssueDetail(session, TARGET)
    expect(detail.ok && detail.value.fixedBy).toHaveLength(5)
  })

  it('leaves the key out when no pull request references the issue', async () => {
    for (const nodes of [[], null]) {
      const detail = await readGithubIssueDetail(
        sessionWith(() => references(nodes)),
        TARGET,
      )
      expect(detail.ok).toBe(true)
      expect(detail.ok && Object.hasOwn(detail.value, 'fixedBy')).toBe(false)
    }
  })

  it('leaves fixedBy out, and still answers the detail, when the second query fails', async () => {
    const session = sessionWith(() => ({
      ok: false as const,
      code: 'unknown' as const,
      message: 'Field closedByPullRequestsReferences does not exist',
    }))
    const detail = await readGithubIssueDetail(session, TARGET)
    expect(detail.ok && detail.value.body).toBe('Full body')
    expect(detail.ok && Object.hasOwn(detail.value, 'fixedBy')).toBe(false)
  })

  it('starts the second query with the detail read, and a throw of it fails nothing', async () => {
    const order: string[] = []
    const session = fakeSession(async ({ name }) => {
      order.push(name)
      if (name === 'IssueFixedBy') throw new Error('socket closed')
      return { ok: true as const, value: { repository: { issue: detailNode } } }
    })
    const detail = await readGithubIssueDetail(session, TARGET)
    expect(order).toEqual(['IssueFixedBy', 'IssueDetail'])
    expect(detail.ok && detail.value.body).toBe('Full body')
  })

  it('returns a missing issue as it is while the second query throws', async () => {
    const session = fakeSession(async ({ name }) => {
      if (name === 'IssueFixedBy') throw new Error('socket closed')
      return { ok: true as const, value: { repository: { issue: null } } }
    })
    const detail = await readGithubIssueDetail(session, TARGET)
    expect(!detail.ok && detail.code).toBe('not-found')
  })
})
