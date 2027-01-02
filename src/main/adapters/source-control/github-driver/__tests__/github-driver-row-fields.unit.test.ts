import { describe, expect, it } from 'vitest'
import { githubChecksCounts } from '../github-driver-checks-counts'
import { mapSummary, SUMMARY_SELECTION } from '../github-issue-driver-mappers'
import { summarySelection } from '../github-driver-pull-request'
import { data, githubDriver, graphqlBody, summaryRow, TARGET } from './github-driver-fixtures'

/*
 * The two fields a list row reads in the list's own request (issue #702, prototype C2): the
 * conversation's comment count and the head's checks by outcome, from the rollup's counts.
 * The counts' answer is the shape github.com gives for `contexts(first: 1) { checkRunCountsByState … }`.
 */

const COUNTS = {
  checkRunCount: 9,
  checkRunCountsByState: [
    { state: 'SUCCESS', count: 6 },
    { state: 'SKIPPED', count: 1 },
    { state: 'FAILURE', count: 1 },
    { state: 'IN_PROGRESS', count: 1 },
  ],
  statusContextCount: 1,
  statusContextCountsByState: [{ state: 'SUCCESS', count: 1 }],
}

function rowWith(rollup: object | null, overrides: object = {}) {
  return summaryRow({
    comments: { totalCount: 5 },
    commits: { nodes: [{ commit: { statusCheckRollup: rollup } }] },
    ...overrides,
  })
}

describe('GitHub list row fields', () => {
  it('asks for the comment count and the rollup counts in the row selection', () => {
    const cloud = summarySelection(true)
    expect(cloud).toContain('comments { totalCount }')
    expect(cloud).toContain('counts: contexts(first: 1)')
    expect(cloud).toContain('checkRunCountsByState { state count }')
    expect(cloud).toContain('statusContextCountsByState { state count }')
  })

  it('leaves the rollup counts out for an Enterprise Server, which may lack them', () => {
    const server = summarySelection(false)
    expect(server).toContain('comments { totalCount }')
    expect(server).not.toContain('CountsByState')
    expect(server).not.toContain('contexts(')
  })

  it('reads the comment count and the checks counts of a pull request', async () => {
    const { driver, requests } = githubDriver([
      data({
        repository: { pullRequest: rowWith({ state: 'FAILURE', counts: COUNTS }) },
      }),
    ])
    const outcome = await driver.summary(TARGET)
    expect(outcome).toMatchObject({
      ok: true,
      value: {
        checksState: 'failing',
        checksCounts: { passed: 8, failed: 1, pending: 1, total: 10 },
        commentCount: 5,
      },
    })
    expect(graphqlBody(requests[0]).query).toContain('counts: contexts(first: 1)')
  })

  it('carries the fields on a host-wide list row, in the same search request', async () => {
    const { driver, requests } = githubDriver([
      data({
        search: {
          pageInfo: { hasNextPage: false, endCursor: 'c1' },
          edges: [
            {
              cursor: 'c1',
              node: { __typename: 'PullRequest', ...rowWith({ state: 'PENDING', counts: COUNTS }) },
            },
          ],
        },
      }),
      data({ search: { pageInfo: { hasNextPage: false, endCursor: null }, edges: [] } }),
    ])
    const outcome = await driver.listInvolvingViewer?.({
      target: { provider: 'github', host: 'github.com' },
      involvement: 'authored',
      state: 'open',
      limit: 10,
    })
    expect(outcome?.ok ? outcome.value.items[0] : outcome).toMatchObject({
      number: 7,
      commentCount: 5,
      checksCounts: { passed: 8, failed: 1, pending: 1, total: 10 },
    })
    expect(requests.length).toBeGreaterThan(0)
    expect(requests.every((request) => graphqlBody(request).query.includes('comments {'))).toBe(
      true,
    )
  })

  it('leaves the counts out when the head has no checks or the host sent none', async () => {
    const reads = [
      rowWith(null, { commits: { nodes: [] } }),
      rowWith({ state: 'SUCCESS' }),
      rowWith({
        state: 'SUCCESS',
        counts: {
          checkRunCount: 0,
          checkRunCountsByState: [],
          statusContextCount: 0,
          statusContextCountsByState: [],
        },
      }),
    ]
    for (const row of reads) {
      const { driver } = githubDriver([data({ repository: { pullRequest: row } })])
      const outcome = await driver.summary(TARGET)
      expect(outcome.ok ? 'checksCounts' in outcome.value : null).toBe(false)
    }
  })

  it('leaves the comment count out when the answer has none, as an older recording does', async () => {
    const older = Object.fromEntries(
      Object.entries(rowWith({ state: 'SUCCESS' })).filter(([name]) => name !== 'comments'),
    )
    const { driver } = githubDriver([data({ repository: { pullRequest: older } })])
    const outcome = await driver.summary(TARGET)
    expect(outcome.ok ? 'commentCount' in outcome.value : null).toBe(false)
  })

  it('reads a detail with its own contexts beside the counts, and keeps the comment count', async () => {
    const { driver } = githubDriver([
      data({
        repository: {
          pullRequest: {
            ...rowWith({ state: 'SUCCESS', counts: COUNTS }),
            id: 'PR_1',
            body: 'It does the thing.',
            additions: 1,
            deletions: 1,
            changedFiles: 1,
            repository: {
              name: 'app',
              owner: { login: 'acme' },
              viewerPermission: 'WRITE',
              mergeCommitAllowed: true,
              squashMergeAllowed: true,
              rebaseMergeAllowed: true,
            },
            files: { nodes: [] },
            comments: { totalCount: 4 },
            reviews: { totalCount: 0 },
            reviewThreads: { totalCount: 0, nodes: [] },
            reviewRequests: { nodes: [] },
            autoMergeRequest: null,
            commits: {
              nodes: [
                {
                  commit: {
                    checkSuites: { nodes: [] },
                    statusCheckRollup: { state: 'SUCCESS', contexts: { nodes: [] } },
                  },
                },
              ],
            },
          },
        },
      }),
    ])
    const outcome = await driver.detail(TARGET)
    expect(outcome).toMatchObject({ ok: true, value: { commentCount: 4, commentsCount: 4 } })
  })
})

describe('githubChecksCounts', () => {
  const none = { checkRunCountsByState: [], statusContextCountsByState: [] }

  it('sorts each state into passed, failed or pending', () => {
    const counts = githubChecksCounts({
      checkRunCount: 13,
      checkRunCountsByState: [
        { state: 'SUCCESS', count: 3 },
        { state: 'NEUTRAL', count: 1 },
        { state: 'SKIPPED', count: 1 },
        { state: 'FAILURE', count: 1 },
        { state: 'TIMED_OUT', count: 1 },
        { state: 'CANCELLED', count: 1 },
        { state: 'ACTION_REQUIRED', count: 1 },
        { state: 'STARTUP_FAILURE', count: 1 },
        { state: 'STALE', count: 1 },
        { state: 'QUEUED', count: 1 },
        { state: 'WAITING', count: 1 },
      ],
      statusContextCount: 5,
      statusContextCountsByState: [
        { state: 'SUCCESS', count: 1 },
        { state: 'FAILURE', count: 1 },
        { state: 'ERROR', count: 1 },
        { state: 'PENDING', count: 1 },
        { state: 'EXPECTED', count: 1 },
      ],
    })
    expect(counts).toEqual({ passed: 6, failed: 8, pending: 4, total: 18 })
  })

  it('counts a state it does not know in the total only', () => {
    const counts = githubChecksCounts({
      ...none,
      checkRunCount: 3,
      checkRunCountsByState: [
        { state: 'SUCCESS', count: 1 },
        { state: 'SOMETHING_OLD', count: 1 },
        { state: 'SOMETHING_NEW', count: 1 },
      ],
      statusContextCount: 0,
    })
    expect(counts).toEqual({ passed: 1, failed: 0, pending: 0, total: 3 })
  })

  // A run that completed with no conclusion the host names has nothing left to wait for.
  it('counts a completed run with no conclusion as passed', () => {
    const counts = githubChecksCounts({
      ...none,
      checkRunCount: 2,
      checkRunCountsByState: [
        { state: 'SUCCESS', count: 1 },
        { state: 'COMPLETED', count: 1 },
      ],
      statusContextCount: 0,
    })
    expect(counts).toEqual({ passed: 2, failed: 0, pending: 0, total: 2 })
  })

  it('answers nothing for a head with no checks, and for missing counts', () => {
    expect(githubChecksCounts({ ...none, checkRunCount: 0, statusContextCount: 0 })).toBeNull()
    expect(githubChecksCounts(null)).toBeNull()
    expect(githubChecksCounts(undefined)).toBeNull()
  })

  it('reads null count lists as empty', () => {
    const counts = githubChecksCounts({
      checkRunCount: 2,
      checkRunCountsByState: null,
      statusContextCount: 0,
      statusContextCountsByState: null,
    })
    expect(counts).toEqual({ passed: 0, failed: 0, pending: 0, total: 2 })
  })
})

describe('GitHub issue list row', () => {
  it('reads the comment count with the row’s own selection', () => {
    expect(SUMMARY_SELECTION).toContain('comments { totalCount }')
    const summary = mapSummary('github.com', 'acme/widgets', {
      number: 42,
      url: 'https://github.com/acme/widgets/issues/42',
      title: 'Alignment is off',
      state: 'OPEN',
      stateReason: null,
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-02T00:00:00Z',
      closedAt: null,
      author: { login: 'mona', avatarUrl: null },
      assignees: { nodes: [] },
      labels: { nodes: [{ name: 'bug', color: 'd73a4a', description: null }] },
      comments: { totalCount: 6 },
    })
    expect(summary).toMatchObject({ commentCount: 6, labels: [{ name: 'bug' }] })
  })
})
