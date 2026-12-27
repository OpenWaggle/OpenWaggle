import { describe, expect, it } from 'vitest'
import { createGitlabChangeRequests } from '../gitlab-change-request-driver'
import {
  data,
  detailNode,
  fakeGlab,
  type GlabReply,
  HEAD,
  HOST,
  http,
  mergeRequestData,
  queryOf,
  REPOSITORY,
  summaryNode,
  TARGET,
  variablesOf,
} from './gitlab-driver-fixtures'

function gitlab(replies: readonly GlabReply[]) {
  const fake = fakeGlab(replies)
  return { ...fake, driver: createGitlabChangeRequests({ glab: fake.glab }).driver }
}

describe('GitLab reads', () => {
  it('reads the glab account, and a call without a sign-in as signed out', async () => {
    const { driver } = gitlab([
      data({ currentUser: { username: 'mona', name: 'Mona Lisa' } }),
      data({ currentUser: null }),
    ])
    expect(await driver.viewer(TARGET)).toEqual({
      ok: true,
      value: { login: 'mona', name: 'Mona Lisa' },
    })
    expect(await driver.viewer(TARGET)).toMatchObject({
      ok: false,
      code: 'not-authenticated',
      attention: { kind: 'not-signed-in', provider: 'gitlab', host: HOST, cli: 'glab' },
    })
  })

  it('lists a nested project by state with an author on every row, and passes the cursor back', async () => {
    const { driver, calls } = gitlab([
      data({
        project: {
          mergeRequests: {
            count: 31,
            pageInfo: { hasNextPage: true, endCursor: 'next' },
            nodes: [summaryNode(), null],
          },
        },
      }),
    ])
    const page = await driver.list({ target: TARGET, state: 'merged', limit: 500, cursor: 'here' })
    expect(variablesOf(calls[0])).toEqual({
      fullPath: 'acme/platform/app',
      state: 'merged',
      first: 100,
      after: 'here',
    })
    expect(queryOf(calls[0])).toContain('sort: UPDATED_DESC')
    expect(page).toMatchObject({
      ok: true,
      value: { nextCursor: 'next', totalCount: 31, items: [{ number: 7, author: 'mona' }] },
    })
  })

  it.each([
    ['open', 'opened'],
    ['closed', 'closed'],
    ['all', 'all'],
  ] as const)('lists the %s state as GitLab state %s', async (state, gitlabState) => {
    const { driver, calls } = gitlab([
      data({
        project: {
          mergeRequests: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] },
        },
      }),
    ])
    expect(await driver.list({ target: TARGET, state, limit: 10 })).toMatchObject({
      ok: true,
      value: { items: [], nextCursor: null },
    })
    expect(variablesOf(calls[0])).toMatchObject({ state: gitlabState, after: null })
  })

  it('answers a project the account cannot see as not found', async () => {
    const { driver } = gitlab([data({ project: null })])
    expect(await driver.list({ target: TARGET, state: 'open', limit: 10 })).toMatchObject({
      ok: false,
      code: 'not-found',
    })
  })

  it('maps a summary: state, review decision, checks, mergeability and labels', async () => {
    const { driver } = gitlab([mergeRequestData(summaryNode())])
    expect(await driver.summary(TARGET)).toEqual({
      ok: true,
      value: {
        repository: REPOSITORY,
        number: 7,
        title: 'Add the thing',
        url: `https://${HOST}/acme/platform/app/-/merge_requests/7`,
        baseRef: 'main',
        headRef: 'feature/thing',
        state: 'open',
        headCommit: HEAD,
        author: 'mona',
        reviewDecision: 'approved',
        mergeability: 'mergeable',
        checksState: 'passing',
        updatedAt: '2027-01-01T10:00:00Z',
        labels: [{ name: 'bug', color: 'd73a4a' }],
      },
    })
  })

  it.each([
    [{ draft: true }, { state: 'draft' }],
    [{ state: 'locked' }, { state: 'open' }],
    [{ state: 'merged' }, { state: 'merged' }],
    [{ approved: false, approvedBy: { nodes: [] } }, { reviewDecision: 'review-required' }],
    [{ approvedBy: { nodes: [] } }, { reviewDecision: 'none' }],
    [
      {
        reviewers: {
          nodes: [{ username: 'x', mergeRequestInteraction: { reviewState: 'REQUESTED_CHANGES' } }],
        },
      },
      { reviewDecision: 'changes-requested' },
    ],
    [{ headPipeline: null }, { checksState: 'none' }],
    [{ headPipeline: { status: 'RUNNING' } }, { checksState: 'pending' }],
    [{ headPipeline: { status: 'CANCELED' } }, { checksState: 'failing' }],
    [{ detailedMergeStatus: 'CHECKING' }, { mergeability: 'unknown' }],
    [{ detailedMergeStatus: 'NOT_APPROVED' }, { mergeability: 'blocked' }],
    [{ conflicts: true, detailedMergeStatus: 'CONFLICT' }, { mergeability: 'conflicting' }],
  ])('maps %o to %o', async (overrides, expected) => {
    const { driver } = gitlab([mergeRequestData(summaryNode(overrides))])
    expect(await driver.summary(TARGET)).toMatchObject({ ok: true, value: expected })
  })

  it.each(['Draft: Add the thing', '[Draft] Add the thing', '(draft)Draft: Add the thing'])(
    'toSummary shows the draft %s without the prefix GitLab keeps its draft state in',
    async (title) => {
      const { driver } = gitlab([mergeRequestData(summaryNode({ title, draft: true }))])
      expect(await driver.summary(TARGET)).toMatchObject({
        ok: true,
        value: { title: 'Add the thing', state: 'draft' },
      })
    },
  )

  it('reads the detail with its description, counts, jobs, reviewers and merge verdict', async () => {
    const { driver, calls } = gitlab([mergeRequestData(detailNode())])
    const detail = await driver.detail(TARGET)
    expect(variablesOf(calls[0])).toEqual({ fullPath: 'acme/platform/app', iid: '7' })
    expect(detail).toMatchObject({
      ok: true,
      value: {
        reference: '7',
        body: 'Does the thing.',
        changedFiles: 1,
        additions: 10,
        deletions: 2,
        files: [{ path: 'src/thing.ts', additions: 10, deletions: 2 }],
        checks: [
          { name: 'test', status: 'failed', url: `https://${HOST}/acme/platform/app/-/jobs/91` },
        ],
        checksState: 'failing',
        commentsCount: 4,
        reviewThreadsCount: 3,
        unresolvedReviewThreadsCount: 2,
        merge: { allowed: true, reason: null, methods: ['merge', 'squash'] },
        // hubot approved, so GitLab waits on no reviewer.
        requestedReviewers: [],
        autoMerge: { enabled: false, method: null },
        behindBase: false,
        baseCommit: 'b1b2c3d4e5f6a7b8c9d0a1b2c3d4e5f6a7b8c9d0',
        crossRepository: false,
      },
    })
  })

  it('says why GitLab blocks a merge, and keeps only the method a project enforces', async () => {
    const { driver } = gitlab([
      mergeRequestData(
        detailNode({
          detailedMergeStatus: 'DISCUSSIONS_NOT_RESOLVED',
          squashReadOnly: true,
          squashOnMerge: true,
          sourceProjectId: 12,
          autoMergeEnabled: true,
        }),
      ),
    ])
    expect(await driver.detail(TARGET)).toMatchObject({
      ok: true,
      value: {
        merge: {
          allowed: false,
          reason: 'Resolve every thread before merging.',
          methods: ['squash'],
        },
        autoMerge: { enabled: true, method: 'squash' },
        crossRepository: true,
      },
    })
  })

  it('names a missing merge request', async () => {
    const { driver } = gitlab([mergeRequestData(null)])
    expect(await driver.detail(TARGET)).toMatchObject({
      ok: false,
      code: 'no-change-request',
      message: 'Merge request !7 does not exist in acme/platform/app.',
    })
  })

  // gitlab-driver-detail.ts listed every reviewer as requested, so the header said an approver
  // "has not reviewed yet" and the Pi tools told the agent the review was still asked of them.
  it('lists as requested only the reviewers GitLab still waits on', async () => {
    const states = [
      'UNREVIEWED',
      'REVIEW_STARTED',
      'UNAPPROVED',
      'REVIEWED',
      'APPROVED',
      'REQUESTED_CHANGES',
    ]
    const nodes = [
      ...states.map((state) => ({
        username: state,
        mergeRequestInteraction: { reviewState: state },
      })),
      { username: 'unsaid', mergeRequestInteraction: null },
    ]
    const { driver } = gitlab([mergeRequestData(detailNode({ reviewers: { nodes } }))])
    const detail = await driver.detail(TARGET)
    const logins = detail.ok ? detail.value.requestedReviewers?.map(({ login }) => login) : null

    expect(logins).toEqual(['UNREVIEWED', 'REVIEW_STARTED', 'UNAPPROVED', 'unsaid'])
  })

  it('makes an uploaded avatar a whole address', async () => {
    const { driver } = gitlab([
      mergeRequestData(
        detailNode({ reviewers: { nodes: [{ username: 'x', avatarUrl: '/uploads/a.png' }] } }),
      ),
    ])
    expect(await driver.detail(TARGET)).toMatchObject({
      value: { requestedReviewers: [{ login: 'x', avatarUrl: `https://${HOST}/uploads/a.png` }] },
    })
  })

  it('reads what the glab account may do', async () => {
    const { driver } = gitlab([
      mergeRequestData({
        state: 'opened',
        draft: true,
        squashOnMerge: false,
        squashReadOnly: false,
        autoMergeEnabled: false,
        sourceBranchExists: true,
        userPermissions: {
          canMerge: true,
          canApprove: true,
          createNote: true,
          pushToSourceBranch: true,
          removeSourceBranch: true,
          updateMergeRequest: true,
        },
      }),
    ])
    expect(await driver.permissions?.(TARGET)).toEqual({
      ok: true,
      value: {
        actions: ['merge', 'enable-auto-merge', 'close', 'ready', 'update-branch'],
        mergeMethods: ['merge', 'squash'],
        edit: true,
        comment: true,
        resolveThreads: true,
        reviewVerdicts: ['comment', 'approve'],
        requestReviewers: true,
        labels: true,
      },
    })
  })

  it('reads a closed request with no rights as nothing to do', async () => {
    const { driver } = gitlab([
      mergeRequestData({
        state: 'closed',
        draft: false,
        squashOnMerge: false,
        squashReadOnly: false,
        autoMergeEnabled: false,
        sourceBranchExists: true,
        userPermissions: {
          canMerge: false,
          createNote: false,
          pushToSourceBranch: false,
          removeSourceBranch: false,
          updateMergeRequest: false,
        },
      }),
    ])
    expect(await driver.permissions?.(TARGET)).toMatchObject({
      ok: true,
      value: { actions: [], mergeMethods: [], reviewVerdicts: [], edit: false },
    })
  })

  it('maps a GraphQL refusal of an unknown field to a failure, never a throw', async () => {
    const { driver } = gitlab([http(500, { message: '500 Internal Server Error' })])
    expect(await driver.detail(TARGET)).toMatchObject({ ok: false, code: 'unknown' })
  })
})
