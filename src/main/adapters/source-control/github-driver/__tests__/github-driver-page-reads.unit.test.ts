import { describe, expect, it } from 'vitest'
import { json } from '../../github-api/__tests__/github-api-fake-server'
import { data, githubDriver, graphqlBody, summaryRow, TARGET } from './github-driver-fixtures'

/* The Pull requests page's GitHub reads: the filtered host-wide search and the commits (#702). */

const HOST = { provider: 'github' as const, host: 'github.com' }

function searchReply(numbers: readonly number[], issueCount?: number) {
  return data({
    search: {
      ...(issueCount === undefined ? {} : { issueCount }),
      pageInfo: { hasNextPage: false, endCursor: null },
      edges: numbers.map((number) => ({
        cursor: `c${String(number)}`,
        node: { __typename: 'PullRequest', ...summaryRow({ number }) },
      })),
    },
  })
}

describe('GitHub driver page reads', () => {
  it('puts every filter it supports into the search and answers the search total', async () => {
    const { driver, requests } = githubDriver([searchReply([7], 42)])

    const page = await driver.listInvolvingViewer?.({
      target: HOST,
      involvement: 'review-requested',
      state: 'open',
      limit: 20,
      filters: {
        repositories: ['acme/app', 'acme/web'],
        draft: false,
        labels: ['bug', 'needs "review"'],
        author: 'dependabot[bot]',
        checks: 'failing',
      },
    })

    expect(graphqlBody(requests[0]).variables.q).toBe(
      'is:pr is:open review-requested:@me repo:acme/app repo:acme/web draft:false label:"bug" ' +
        'label:"needs review" author:dependabot[bot] status:failure archived:false sort:updated-desc',
    )
    expect(page).toMatchObject({ ok: true, value: { totalCount: 42, nextCursor: null } })
  })

  it('reads "mine" as two searches, authored and assigned, and gives no total for the pair', async () => {
    const { driver, requests } = githubDriver([searchReply([1], 1), searchReply([2], 1)])

    const page = await driver.listInvolvingViewer?.({
      target: HOST,
      involvement: 'mine',
      state: 'open',
      limit: 10,
    })

    expect(requests.map((request) => graphqlBody(request).variables.q)).toEqual([
      'is:pr is:open author:@me archived:false sort:updated-desc',
      'is:pr is:open assignee:@me archived:false sort:updated-desc',
    ])
    expect(page?.ok ? page.value.items.map((item) => item.number) : page).toEqual([1, 2])
    expect(page?.ok ? 'totalCount' in page.value : page).toBe(false)
  })

  it("maps a request's commits with their authors and own checks", async () => {
    const { driver, requests } = githubDriver([
      data({
        repository: {
          pullRequest: {
            commits: {
              totalCount: 2,
              pageInfo: { hasNextPage: true, endCursor: 'k2' },
              nodes: [
                {
                  commit: {
                    oid: 'aaa',
                    messageHeadline: 'Add the thing',
                    authoredDate: '2027-01-01T10:00:00Z',
                    author: {
                      name: 'Mona',
                      user: { login: 'mona', avatarUrl: 'https://avatars.example/mona', name: '' },
                    },
                    statusCheckRollup: { state: 'FAILURE' },
                  },
                },
                {
                  commit: {
                    oid: 'bbb',
                    messageHeadline: 'Fix it',
                    authoredDate: null,
                    author: { name: 'Someone', user: null },
                    statusCheckRollup: null,
                  },
                },
              ],
            },
          },
        },
      }),
    ])

    const commits = await driver.commits?.(TARGET, 'k0')

    expect(graphqlBody(requests[0]).variables).toMatchObject({ number: 7, after: 'k0' })
    expect(commits).toEqual({
      ok: true,
      account: 'octo',
      value: {
        commits: [
          {
            oid: 'aaa',
            headline: 'Add the thing',
            authorName: 'Mona',
            author: { login: 'mona', avatarUrl: 'https://avatars.example/mona' },
            authoredAt: '2027-01-01T10:00:00Z',
            checksState: 'failing',
          },
          {
            oid: 'bbb',
            headline: 'Fix it',
            authorName: 'Someone',
            author: null,
            authoredAt: null,
            checksState: 'none',
          },
        ],
        nextCursor: 'k2',
        totalCount: 2,
      },
    })
  })

  it('reads the diff of the base against the head the person saw', async () => {
    const file = { filename: 'a.ts', status: 'modified', additions: 1, deletions: 0, patch: '@@ x' }
    const base = () => json({ base: { sha: 'base1' } })
    const compare = () => json({ files: [file] })
    const { driver, requests } = githubDriver([base, compare, base, compare])
    const pinned = 'abc1234'

    const files = await driver.diffFilesAtCommit?.(TARGET, { headCommit: pinned, cursor: null })
    const patch = await driver.filePatchAtCommit?.(TARGET, { path: 'a.ts', headCommit: pinned })

    expect(new URL(requests[1]?.url ?? '').pathname).toBe('/repos/acme/app/compare/base1...abc1234')
    expect(files).toMatchObject({
      ok: true,
      value: { files: [{ path: 'a.ts', change: 'modified' }], nextCursor: null },
    })
    expect(patch).toMatchObject({ ok: true, value: { path: 'a.ts', patch: '@@ x' } })
  })

  it('answers a file the pinned diff does not change as not found', async () => {
    const { driver } = githubDriver([
      () => json({ base: { sha: 'base1' } }),
      () => json({ files: [] }),
    ])

    await expect(
      driver.filePatchAtCommit?.(TARGET, { path: 'b.ts', headCommit: 'abc1234' }),
    ).resolves.toMatchObject({ ok: false, code: 'not-found' })
  })
})
