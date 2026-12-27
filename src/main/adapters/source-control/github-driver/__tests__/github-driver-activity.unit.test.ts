import { describe, expect, it } from 'vitest'
import {
  checkRun,
  data,
  githubDriver,
  graphqlBody,
  HEAD,
  statusContext,
  TARGET,
} from './github-driver-fixtures'

const OCTO = {
  __typename: 'User',
  login: 'octo',
  avatarUrl: 'https://avatars/octo',
  name: 'Octo Cat',
}

function remark(id: string, body: string, createdAt: string) {
  return {
    id,
    body,
    createdAt,
    lastEditedAt: null,
    url: `https://github.com/acme/app/pull/7#${id}`,
    viewerCanUpdate: true,
    author: OCTO,
    reactionGroups: [
      { content: 'THUMBS_UP', viewerHasReacted: true, reactors: { totalCount: 2 } },
      { content: 'EYES', viewerHasReacted: false, reactors: { totalCount: 0 } },
    ],
  }
}

function thread(overrides: object) {
  return {
    id: 'PRRT_1',
    path: 'src/thing.ts',
    line: 12,
    originalLine: 12,
    diffSide: 'RIGHT',
    isResolved: false,
    isOutdated: false,
    viewerCanResolve: true,
    viewerCanUnresolve: false,
    viewerCanReply: true,
    comments: { totalCount: 1, nodes: [remark('PRRC_1', 'Rename this.', '2027-01-01T09:30:00Z')] },
    ...overrides,
  }
}

const DONE = { hasNextPage: false, endCursor: null }

describe('GitHub driver activity and checks', () => {
  it('reads the conversation, a resolved and an outdated thread, and the timeline', async () => {
    const { driver, requests } = githubDriver([
      data({
        repository: {
          pullRequest: {
            comments: {
              pageInfo: DONE,
              nodes: [remark('IC_1', 'Looks close.', '2027-01-01T09:10:00Z')],
            },
            reviews: {
              pageInfo: DONE,
              nodes: [
                {
                  ...remark('PRR_1', 'Nearly.', '2027-01-01T09:00:00Z'),
                  state: 'CHANGES_REQUESTED',
                  submittedAt: '2027-01-01T09:20:00Z',
                },
              ],
            },
            reviewThreads: {
              pageInfo: DONE,
              nodes: [
                thread({ isResolved: true, viewerCanUnresolve: true }),
                thread({
                  id: 'PRRT_2',
                  line: null,
                  originalLine: 4,
                  diffSide: 'LEFT',
                  isOutdated: true,
                  comments: {
                    totalCount: 31,
                    nodes: [remark('PRRC_2', 'Old line.', '2027-01-01T08:00:00Z')],
                  },
                }),
              ],
            },
            timelineItems: {
              pageInfo: { hasNextPage: true, endCursor: 'T1' },
              nodes: [
                {
                  __typename: 'LabeledEvent',
                  id: 'LE_1',
                  createdAt: '2027-01-01T08:30:00Z',
                  actor: OCTO,
                  label: { name: 'bug' },
                },
                {
                  __typename: 'PullRequestCommit',
                  id: 'PRC_1',
                  commit: {
                    abbreviatedOid: 'a1b2c3d',
                    messageHeadline: 'Add the thing',
                    committedDate: '2027-01-01T08:00:00Z',
                    author: { user: { login: 'mona', avatarUrl: null } },
                  },
                },
                { __typename: 'SubscribedEvent' },
              ],
            },
          },
        },
      }),
      // The second round asks only for the timeline, which said it has more.
      data({
        repository: {
          pullRequest: {
            timelineItems: {
              pageInfo: DONE,
              nodes: [
                {
                  __typename: 'MergedEvent',
                  id: 'ME_1',
                  createdAt: '2027-01-01T11:00:00Z',
                  actor: OCTO,
                  mergeRefName: 'main',
                  commit: { abbreviatedOid: 'f00ba12' },
                },
              ],
            },
          },
        },
      }),
    ])
    const outcome = await driver.activity?.(TARGET)
    expect(outcome).toMatchObject({ ok: true, account: 'octo' })
    const activity = outcome?.ok ? outcome.value : null
    expect(
      activity?.conversation.map((entry) => [entry.id, entry.kind, entry.reviewVerdict]),
    ).toEqual([
      ['IC_1', 'comment', undefined],
      ['PRR_1', 'review', 'request-changes'],
    ])
    expect(activity?.conversation[0]?.reactions).toEqual([
      { content: 'thumbs-up', count: 2, viewerReacted: true },
    ])
    expect(activity?.reviewThreads).toMatchObject([
      {
        id: 'PRRT_1',
        path: 'src/thing.ts',
        line: 12,
        side: 'right',
        resolved: true,
        outdated: false,
        viewerCanResolve: true,
        truncated: false,
      },
      { id: 'PRRT_2', line: 4, side: 'left', resolved: false, outdated: true, truncated: true },
    ])
    expect(activity?.timeline).toMatchObject([
      {
        id: 'LE_1',
        kind: 'labeled',
        text: 'Added the label bug',
        actor: { login: 'octo', name: 'Octo Cat' },
      },
      {
        id: 'PRC_1',
        kind: 'committed',
        text: 'Added commit a1b2c3d: Add the thing',
        actor: { login: 'mona' },
      },
      { id: 'ME_1', kind: 'merged', text: 'Merged f00ba12 into main' },
    ])
    // A thread holds more comments than were read.
    expect(activity?.truncated).toBe(true)
    expect(graphqlBody(requests[1]).variables).toMatchObject({
      with_comments: false,
      with_reviews: false,
      with_reviewThreads: false,
      with_timelineItems: true,
      timelineItemsAfter: 'T1',
    })
  })

  it("gives check runs and commit statuses stable ids, whether each is required, and whether its log and re-run are GitHub Actions'", async () => {
    const { driver } = githubDriver([
      data({
        repository: {
          pullRequest: {
            headRefOid: HEAD,
            commits: {
              nodes: [
                {
                  commit: {
                    statusCheckRollup: {
                      state: 'FAILURE',
                      contexts: {
                        pageInfo: DONE,
                        nodes: [
                          checkRun({ conclusion: 'FAILURE', title: '2 tests failed' }),
                          checkRun({
                            databaseId: 102,
                            name: 'lint',
                            status: 'IN_PROGRESS',
                            conclusion: null,
                            isRequired: false,
                          }),
                          checkRun({
                            databaseId: 103,
                            name: 'Vercel',
                            checkSuite: { app: { slug: 'vercel' }, workflowRun: null },
                          }),
                          statusContext({ state: 'ERROR' }),
                        ],
                      },
                    },
                  },
                },
              ],
            },
          },
        },
      }),
    ])
    const outcome = await driver.checks?.(TARGET)
    expect(outcome).toEqual({
      ok: true,
      account: 'octo',
      value: {
        headCommit: HEAD,
        // The reply named no head branch.
        branchCommit: null,
        state: 'failing',
        checks: [
          {
            id: 'check-run:101',
            name: 'CI / unit',
            status: 'failed',
            url: checkRun().detailsUrl,
            required: true,
            description: '2 tests failed',
            startedAt: '2027-01-01T09:00:00Z',
            completedAt: '2027-01-01T09:05:00Z',
            hasLog: true,
            rerunnable: true,
          },
          expect.objectContaining({
            id: 'check-run:102',
            name: 'CI / lint',
            status: 'pending',
            required: false,
          }),
          // Vercel's check run is not GitHub Actions': no log or re-run here.
          expect.objectContaining({
            id: 'check-run:103',
            name: 'Vercel',
            status: 'passed',
            hasLog: false,
            rerunnable: false,
          }),
          {
            id: 'status:license/cla',
            name: 'license/cla',
            status: 'failed',
            url: 'https://cla.example.com/acme/app/7',
            required: false,
            description: 'Contributor License Agreement is signed.',
            startedAt: '2027-01-01T09:01:00Z',
            hasLog: false,
            rerunnable: false,
          },
        ],
        truncated: false,
      },
    })
  })
})
