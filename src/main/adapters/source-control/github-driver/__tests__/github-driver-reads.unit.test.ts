import { describe, expect, it } from 'vitest'
import { json, quotaHeaders, T0 } from '../../github-api/__tests__/github-api-fake-server'
import {
  checkRun,
  data,
  detailRow,
  githubDriver,
  graphqlBody,
  HEAD,
  REPOSITORY,
  statusContext,
  summaryRow,
  TARGET,
} from './github-driver-fixtures'

function searchEdge(cursor: string, number: number, updatedAt: string) {
  return {
    cursor,
    node: {
      __typename: 'PullRequest',
      ...summaryRow({
        number,
        updatedAt,
        url: `https://github.com/acme/app/pull/${number}`,
        repository: { name: 'app', owner: { login: 'acme' } },
      }),
    },
  }
}

function search(edges: ReturnType<typeof searchEdge>[], hasNextPage: boolean) {
  const last = edges.at(-1)
  return data({
    search: { pageInfo: { hasNextPage, endCursor: last?.cursor ?? null }, edges },
  })
}

describe('GitHub driver reads', () => {
  it('maps a detail whose merge branch protection blocks for a missing review', async () => {
    const { driver, requests } = githubDriver([
      data({
        repository: {
          pullRequest: detailRow({
            mergeStateStatus: 'BLOCKED',
            reviewDecision: 'REVIEW_REQUIRED',
            autoMergeRequest: { mergeMethod: 'SQUASH' },
            baseRef: { compare: { behindBy: 3 } },
            isCrossRepository: true,
          }),
        },
      }),
    ])
    const outcome = await driver.detail(TARGET)
    expect(outcome).toMatchObject({
      ok: true,
      account: 'octo',
      value: {
        number: 7,
        reference: '7',
        state: 'open',
        headCommit: HEAD,
        author: 'mona',
        body: 'It does the thing.',
        changedFiles: 2,
        reviewDecision: 'review-required',
        mergeability: 'blocked',
        checksState: 'passing',
        commentsCount: 4,
        reviewThreadsCount: 2,
        unresolvedReviewThreadsCount: 1,
        behindBase: true,
        // github-driver-detail.ts named no head repository, so Work on this guessed from Git.
        crossRepository: true,
        autoMerge: { enabled: true, method: 'squash' },
        labels: [{ name: 'bug', color: 'd73a4a' }],
        requestedReviewers: [
          { login: 'hubot', name: 'Hubot', isBot: false },
          { login: 'acme/core', name: 'Core', isBot: false },
        ],
        checks: [
          { name: 'CI / unit', status: 'passed', url: checkRun().detailsUrl },
          { name: 'license/cla', status: 'passed' },
        ],
        merge: {
          allowed: false,
          reason: 'The pull request needs an approving review before it can merge.',
          methods: ['squash', 'rebase'],
        },
      },
    })
    const body = graphqlBody(requests[0])
    expect(requests[0]?.url).toBe('https://api.github.com/graphql')
    expect(body.variables).toMatchObject({ owner: 'acme', name: 'app', number: 7 })
    expect(body.variables.headRef).toBe('refs/pull/7/head')
    expect(body.query).toContain('isRequired(pullRequestNumber: $number)')
  })

  it('leaves out the fields an Enterprise Server may lack and degrades the merge reason', async () => {
    const enterprise = { ...REPOSITORY, host: 'git.acme.internal' }
    const {
      mergeStateStatus: _status,
      baseRef: _baseRef,
      ...row
    } = detailRow({
      mergeable: 'MERGEABLE',
      reviewDecision: 'CHANGES_REQUESTED',
    })
    const { driver, requests } = githubDriver([data({ repository: { pullRequest: row } })])
    const outcome = await driver.detail({ repository: enterprise, number: 7 })
    expect(requests[0]?.url).toBe('https://git.acme.internal/api/graphql')
    const body = graphqlBody(requests[0])
    expect(body.query).not.toContain('mergeStateStatus')
    expect(body.query).not.toContain('isRequired')
    expect(body.query).not.toContain('$headRef')
    expect(outcome.ok ? outcome.value : null).toMatchObject({
      repository: enterprise,
      mergeability: 'mergeable',
      merge: {
        allowed: false,
        reason: 'A reviewer requested changes. Resolve them before merging.',
      },
    })
    expect(outcome.ok ? 'behindBase' in outcome.value : null).toBe(false)
  })

  it('pages the host-wide list across both searches without repeating a request', async () => {
    const { driver, requests } = githubDriver([
      search(
        [searchEdge('i1', 1, '2027-01-01T10:00:00Z'), searchEdge('i3', 3, '2027-01-01T08:00:00Z')],
        true,
      ),
      search(
        [searchEdge('r1', 1, '2027-01-01T10:00:00Z'), searchEdge('r2', 2, '2027-01-01T09:00:00Z')],
        false,
      ),
      search([searchEdge('i3', 3, '2027-01-01T08:00:00Z')], false),
    ])
    const target = { provider: 'github' as const, host: 'github.com' }
    const first = await driver.listInvolvingViewer?.({
      target,
      involvement: 'involved',
      state: 'open',
      limit: 2,
    })
    expect(first?.ok ? first.value.items.map((item) => item.number) : first).toEqual([1, 2])
    const queries = requests.map((request) => graphqlBody(request).variables.q)
    expect(queries).toEqual([
      'is:pr is:open involves:@me archived:false sort:updated-desc',
      'is:pr is:open review-requested:@me archived:false sort:updated-desc',
    ])
    const cursor = first?.ok ? first.value.nextCursor : null
    expect(cursor).not.toBeNull()

    const second = await driver.listInvolvingViewer?.({
      target,
      involvement: 'involved',
      state: 'open',
      limit: 2,
      ...(cursor === null || cursor === undefined ? {} : { cursor }),
    })
    expect(second).toMatchObject({ ok: true, value: { nextCursor: null } })
    expect(second?.ok ? second.value.items.map((item) => item.number) : second).toEqual([3])
    // The finished review-requested search is not asked again.
    expect(requests).toHaveLength(3)
    expect(graphqlBody(requests[2]).variables.after).toBe('i1')
  })

  it.each([
    {
      name: 'SAML single sign-on, with the sign-on page and the credential used',
      reply: () =>
        json(
          {
            data: null,
            errors: [
              {
                type: 'FORBIDDEN',
                message: 'Resource protected by organization SAML enforcement.',
              },
            ],
          },
          {
            headers: {
              'x-github-sso':
                'required; url=https://github.com/orgs/acme/sso?authorization_request=X',
            },
          },
        ),
      expected: {
        code: 'forbidden',
        message: expect.stringMatching(
          /SAML single sign-on.*https:\/\/github\.com\/orgs\/acme\/sso.*the gh account octo/su,
        ),
      },
    },
    {
      name: 'a spent quota, with when to try again',
      reply: () =>
        json(
          { data: null, errors: [{ type: 'RATE_LIMITED', message: 'API rate limit exceeded.' }] },
          {
            headers: quotaHeaders({
              resource: 'graphql',
              limit: 5000,
              remaining: 0,
              resetAt: T0 + 60_000,
            }),
          },
        ),
      expected: { code: 'rate-limited', retryAt: T0 + 60_000 },
    },
    {
      name: 'a repository the account cannot see, with the attention to switch account',
      reply: data({ repository: null }),
      expected: {
        code: 'not-found',
        attention: {
          kind: 'no-account-access',
          host: 'github.com',
          repository: 'acme/app',
          accounts: ['octo'],
        },
      },
    },
    {
      name: 'a pull request number the repository does not have',
      reply: data({ repository: { pullRequest: null } }),
      expected: {
        code: 'no-change-request',
        message: 'Pull request #7 does not exist in acme/app.',
      },
    },
  ])('answers $name', async ({ reply, expected }) => {
    const { driver } = githubDriver([reply])
    const outcome = await driver.summary(TARGET)
    expect(outcome).toMatchObject({ ok: false, ...expected })
    expect(JSON.stringify(outcome)).not.toContain('ghp_')
  })

  // github-driver-check-contexts.ts passed a check's `detailsUrl` and a status's `targetUrl` on,
  // and any integration with status access sets a status's. An older CI system's `http:` status
  // link is dropped too, on purpose (ADR 0109, "A host's link is shown on `https` only").
  it.each([
    ['file:///etc/passwd', 'javascript:alert(1)'],
    ['http://ci.example.com/run/1', 'http://cla.example.com/acme/app/7'],
  ])('drops a check link that is not https: %s, %s', async (detailsUrl, targetUrl) => {
    const { driver } = githubDriver([
      data({
        repository: {
          pullRequest: detailRow({
            commits: {
              nodes: [
                {
                  commit: {
                    statusCheckRollup: {
                      state: 'SUCCESS',
                      contexts: {
                        nodes: [checkRun({ detailsUrl }), statusContext({ targetUrl })],
                      },
                    },
                  },
                },
              ],
            },
          }),
        },
      }),
    ])

    const outcome = await driver.detail(TARGET)

    expect(outcome).toMatchObject({
      ok: true,
      value: {
        checks: [
          { name: 'CI / unit', url: null },
          { name: 'license/cla', url: null },
        ],
      },
    })
  })
})
