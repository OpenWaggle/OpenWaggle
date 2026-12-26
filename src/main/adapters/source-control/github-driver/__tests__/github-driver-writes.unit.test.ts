import { describe, expect, it } from 'vitest'
import { json } from '../../github-api/__tests__/github-api-fake-server'
import {
  checkRun,
  data,
  detailRow,
  githubDriver,
  graphqlBody,
  HEAD,
  statusContext,
  TARGET,
} from './github-driver-fixtures'

const MOVED = 'f'.repeat(40)

function actionState(headRefOid = HEAD) {
  return data({
    repository: {
      pullRequest: { id: 'PR_kwDOAAAB', state: 'OPEN', headRefOid, headRef: { id: 'REF_1' } },
    },
  })
}

function closedState(branchCommit: string | null) {
  const target = branchCommit === null ? null : { oid: branchCommit }
  return data({
    repository: {
      pullRequest: {
        id: 'PR_kwDOAAAB',
        state: 'MERGED',
        headRefOid: HEAD,
        headRef: { id: 'REF_1', target },
      },
    },
  })
}

function refused(message: string) {
  return () =>
    json({ data: { mergePullRequest: null }, errors: [{ type: 'UNPROCESSABLE', message }] })
}

describe('GitHub driver writes', () => {
  it('merges pinned to the head, selecting only the id, then reads the request again', async () => {
    const { driver, requests, asked } = githubDriver([
      actionState(),
      data({ mergePullRequest: { pullRequest: { id: 'PR_kwDOAAAB' } } }),
      data({
        repository: {
          pullRequest: detailRow({
            state: 'MERGED',
            mergeable: 'UNKNOWN',
            mergeStateStatus: 'UNKNOWN',
          }),
        },
      }),
    ])
    const outcome = await driver.runAction?.(TARGET, {
      action: 'merge',
      method: 'squash',
      expectedHeadCommit: HEAD,
    })
    expect(outcome).toMatchObject({
      ok: true,
      account: 'octo',
      value: { state: 'merged', merge: { allowed: false } },
    })
    const mutation = graphqlBody(requests[1])
    expect(mutation.query).toContain('mergePullRequest(input: { pullRequestId: $id')
    expect(mutation.query).toContain('expectedHeadOid: $head')
    expect(mutation.query).toContain('{ pullRequest { id } }')
    expect(mutation.variables).toEqual({ id: 'PR_kwDOAAAB', method: 'SQUASH', head: HEAD })
    expect(graphqlBody(requests[2]).operationName).toBe('PullRequestDetail')
    // The credential that writes is asked for a write, for the read of ids too.
    expect(asked).toEqual([
      { host: 'github.com', repository: TARGET.repository, operation: 'write' },
    ])
  })

  it('answers a merge GitHub applied as done, with no detail, when the read after it fails', async () => {
    const { driver } = githubDriver([
      actionState(),
      data({ mergePullRequest: { pullRequest: { id: 'PR_kwDOAAAB' } } }),
      () => new Response('', { status: 502 }),
    ])
    const outcome = await driver.runAction?.(TARGET, {
      action: 'merge',
      method: 'merge',
      expectedHeadCommit: HEAD,
    })
    expect(outcome).toEqual({ ok: true, account: 'octo', value: null })
  })

  it('says the outcome is unknown, and sends nothing again, when a comment loses its answer', async () => {
    const { driver, requests } = githubDriver([
      data({ repository: { pullRequest: { id: 'PR_kwDOAAAB', headRefOid: HEAD } } }),
      () =>
        Promise.reject(
          new TypeError('fetch failed', {
            cause: Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }),
          }),
        ),
    ])
    const outcome = await driver.comment?.(TARGET, 'Looks good.')
    expect(outcome).toMatchObject({
      ok: false,
      code: 'unknown',
      message: expect.stringContaining(
        'The outcome is not known: GitHub may have applied the change. Read the pull request again before you retry.',
      ),
    })
    expect(requests).toHaveLength(2)
  })

  it('refuses to enable auto-merge on a head that moved since it was read', async () => {
    const { driver, requests } = githubDriver([actionState(MOVED)])
    const outcome = await driver.runAction?.(TARGET, {
      action: 'enable-auto-merge',
      method: 'squash',
      expectedHeadCommit: HEAD,
    })
    expect(outcome).toMatchObject({ ok: false, code: 'head-moved' })
    expect(requests).toHaveLength(1)
  })

  // github-driver-actions.ts deleted a closed request's branch whatever its commit.
  it.each([MOVED, null])(
    'keeps a branch whose commit (%s) is not the request head, and sends no delete',
    async (branchCommit) => {
      const { driver, requests } = githubDriver([closedState(branchCommit)])
      const outcome = await driver.runAction?.(TARGET, { action: 'delete-branch' })

      expect(outcome).toMatchObject({
        ok: false,
        code: 'head-moved',
        message: 'The branch has commits this pull request does not have.',
      })
      expect(requests).toHaveLength(1)
    },
  )

  it('deletes a branch whose commit is the request head', async () => {
    const { driver, requests } = githubDriver([
      closedState(HEAD),
      data({ deleteRef: { clientMutationId: null } }),
      data({ repository: { pullRequest: null } }),
    ])
    await driver.runAction?.(TARGET, { action: 'delete-branch' })

    expect(graphqlBody(requests[1])).toMatchObject({ variables: { ref: 'REF_1' } })
  })

  it.each([
    {
      name: 'before asking GitHub when the head already moved',
      replies: [actionState(MOVED)],
      expected: { code: 'head-moved', message: expect.stringContaining('from a1b2c3d to fffffff') },
      requests: 1,
    },
    {
      name: 'when GitHub refuses the merge because the head moved meanwhile',
      replies: [
        actionState(),
        refused('Head branch was modified. Review and try the merge again.'),
      ],
      expected: { code: 'head-moved' },
      requests: 2,
    },
    {
      name: "with GitHub's reason when the request cannot merge",
      replies: [
        actionState(),
        refused('Pull request is not mergeable: 2 of 3 required status checks are failing.'),
      ],
      expected: {
        code: 'rejected',
        message: expect.stringContaining('2 of 3 required status checks are failing'),
      },
      requests: 2,
    },
  ])('refuses a merge $name', async ({ replies, expected, requests: count }) => {
    const { driver, requests } = githubDriver(replies)
    const outcome = await driver.runAction?.(TARGET, {
      action: 'merge',
      method: 'merge',
      expectedHeadCommit: HEAD,
    })
    expect(outcome).toMatchObject({ ok: false, ...expected })
    expect(requests).toHaveLength(count)
  })

  it('submits a review with a multi-line comment in one mutation pinned to the head', async () => {
    const { driver, requests } = githubDriver([
      data({ repository: { pullRequest: { id: 'PR_kwDOAAAB', headRefOid: HEAD } } }),
      data({ addPullRequestReview: { clientMutationId: null } }),
    ])
    const outcome = await driver.submitReview?.(TARGET, {
      verdict: 'request-changes',
      body: 'A few things.',
      expectedHeadCommit: HEAD,
      comments: [
        { path: 'src/thing.ts', line: 14, startLine: 12, side: 'right', body: 'Split this.' },
        // A range is one-sided by contract: a left range starts on the left too.
        { path: 'src/old.ts', line: 3, startLine: 1, side: 'left', body: 'Why remove this?' },
      ],
    })
    expect(outcome).toEqual({ ok: true, account: 'octo', value: null })
    const mutation = graphqlBody(requests[1])
    expect(mutation.query).toContain('commitOID: $commit')
    expect(mutation.variables).toEqual({
      id: 'PR_kwDOAAAB',
      event: 'REQUEST_CHANGES',
      body: 'A few things.',
      commit: HEAD,
      threads: [
        {
          path: 'src/thing.ts',
          line: 14,
          side: 'RIGHT',
          startLine: 12,
          startSide: 'RIGHT',
          body: 'Split this.',
        },
        {
          path: 'src/old.ts',
          line: 3,
          side: 'LEFT',
          startLine: 1,
          startSide: 'LEFT',
          body: 'Why remove this?',
        },
      ],
    })
  })

  it("re-runs a workflow run's failed jobs and says why a commit status cannot be re-run", async () => {
    const { driver, requests } = githubDriver([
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
                        pageInfo: { hasNextPage: false, endCursor: null },
                        nodes: [checkRun({ conclusion: 'FAILURE' }), statusContext()],
                      },
                    },
                  },
                },
              ],
            },
          },
        },
      }),
      () => new Response(null, { status: 201 }),
    ])
    const outcome = await driver.rerunChecks?.(TARGET, {
      checkIds: ['status:license/cla', 'check-run:101'],
    })
    expect(outcome).toEqual({
      ok: true,
      account: 'octo',
      value: [
        {
          checkId: 'status:license/cla',
          rerun: false,
          detail: 'A commit status is set by an outside service; re-run it there.',
        },
        { checkId: 'check-run:101', rerun: true, detail: null },
      ],
    })
    expect(requests[1]?.method).toBe('POST')
    expect(requests[1]?.url).toBe(
      'https://api.github.com/repos/acme/app/actions/runs/9/rerun-failed-jobs',
    )
  })
})
