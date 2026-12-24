import { fromAny } from '@total-typescript/shoehorn'
import { describe, expect, it } from 'vitest'
import { json } from '../../github-api/__tests__/github-api-fake-server'
import { data, githubDriver, graphqlBody, HEAD, summaryRow, TARGET } from './github-driver-fixtures'

/* What the driver refuses or words differently so a person is not misled or a write misplaced. */

const SAML_MESSAGE =
  'Resource protected by organization SAML enforcement. You must grant your Personal Access token access to this organization.'

function unauthorized() {
  return () => json({ message: 'Bad credentials' }, { status: 401 })
}

describe('GitHub driver guards', () => {
  it('answers a repository GitHub withheld for SAML as forbidden with the sign-on page', async () => {
    const { driver } = githubDriver([
      () =>
        json(
          {
            data: { repository: null },
            errors: [{ type: 'FORBIDDEN', path: ['repository'], message: SAML_MESSAGE }],
          },
          {
            headers: {
              'x-github-sso':
                'required; url=https://github.com/orgs/acme/sso?authorization_request=X',
            },
          },
        ),
    ])
    const outcome = await driver.summary(TARGET)
    expect(outcome).toMatchObject({
      ok: false,
      code: 'forbidden',
      message: expect.stringMatching(
        /SAML single sign-on.*https:\/\/github\.com\/orgs\/acme\/sso/su,
      ),
    })
    expect(outcome).not.toHaveProperty('attention')
  })

  it('keeps a repository withheld as NOT_FOUND a not-found answer', async () => {
    const { driver } = githubDriver([
      () =>
        json({
          data: { repository: null },
          errors: [{ type: 'NOT_FOUND', path: ['repository'], message: 'Could not resolve.' }],
        }),
    ])
    expect(await driver.summary(TARGET)).toMatchObject({
      ok: false,
      code: 'not-found',
      attention: { kind: 'no-account-access' },
    })
  })

  it.each([
    { name: 'a label named ..', call: 'labels' },
    { name: 'a file path that climbs out of the repository', call: 'file' },
    { name: 'a repository named .', call: 'repository' },
  ] as const)('refuses $name before sending anything', async ({ call }) => {
    const { driver, requests } = githubDriver([])
    const outcome =
      call === 'labels'
        ? await driver.setLabels?.(TARGET, { labels: ['bug', '..'], applied: false })
        : call === 'file'
          ? await driver.fileContents?.(TARGET, { path: 'src/../../../../user/emails' })
          : await driver.summary({
              ...TARGET,
              repository: { ...TARGET.repository, repository: '.' },
            })
    expect(outcome).toMatchObject({
      ok: false,
      code: 'rejected',
      message: expect.stringContaining('is not a valid'),
    })
    expect(requests).toHaveLength(0)
  })

  it.each([
    {
      name: 'a token saved in Settings: replace it there, no gh sign-in offered',
      credential: { source: 'settings' },
      message:
        /token saved in Settings \(account octo\).*Settings > Connections > Source control/su,
    },
    {
      name: 'an environment token: name the variable and that it outranks the account picked',
      credential: { source: 'environment', environmentVariable: 'GH_TOKEN' },
      message: /did not accept GH_TOKEN.*outranks the account picked for this repository/su,
    },
  ] as const)('words a refused token from $name', async ({ credential, message }) => {
    const { driver } = githubDriver([unauthorized()], credential)
    const outcome = await driver.summary(TARGET)
    expect(outcome).toMatchObject({ ok: false, code: 'not-authenticated', message })
    expect(outcome).not.toHaveProperty('attention')
  })

  it('offers no account switch when an environment token cannot see the repository', async () => {
    const { driver } = githubDriver([data({ repository: null })], {
      source: 'environment',
      environmentVariable: 'GITHUB_TOKEN',
    })
    const outcome = await driver.summary(TARGET)
    expect(outcome).toMatchObject({
      ok: false,
      code: 'not-found',
      message: expect.stringContaining('change or unset GITHUB_TOKEN'),
    })
    expect(outcome).not.toHaveProperty('attention')
  })

  it('keeps the sign-in attention for a refused gh token and names the account', async () => {
    const { driver } = githubDriver([unauthorized()])
    expect(await driver.summary(TARGET)).toMatchObject({
      ok: false,
      code: 'not-authenticated',
      message: expect.stringContaining('the gh account octo'),
      attention: { kind: 'not-signed-in', cli: 'gh' },
    })
  })

  it('refuses to reply to a thread of another pull request and sends no mutation', async () => {
    const { driver, requests } = githubDriver([
      data({
        node: {
          __typename: 'PullRequestReviewThread',
          pullRequest: { number: 8, repository: { nameWithOwner: 'acme/app' } },
        },
      }),
    ])
    const outcome = await driver.replyToThread?.(TARGET, { threadId: 'PRRT_1', body: 'Done.' })
    expect(outcome).toMatchObject({ ok: false, code: 'invalid-target' })
    expect(requests).toHaveLength(1)
    expect(graphqlBody(requests[0]).operationName).toBe('NodePullRequest')
  })

  it('resolves a thread of the target pull request', async () => {
    const { driver, requests } = githubDriver([
      data({
        node: {
          __typename: 'PullRequestReviewThread',
          pullRequest: { number: 7, repository: { nameWithOwner: 'Acme/App' } },
        },
      }),
      data({ resolveReviewThread: { clientMutationId: null } }),
    ])
    const outcome = await driver.setThreadResolved?.(TARGET, { threadId: 'PRRT_1', resolved: true })
    expect(outcome).toEqual({ ok: true, account: 'octo', value: null })
    expect(graphqlBody(requests[1]).variables).toEqual({ thread: 'PRRT_1' })
  })

  it('refuses a review with line comments that names no head commit', async () => {
    const { driver, requests } = githubDriver([])
    const outcome = await driver.submitReview?.(
      TARGET,
      fromAny({
        verdict: 'comment',
        body: '',
        comments: [{ path: 'a.ts', line: 1, side: 'right', body: 'Hm.' }],
      }),
    )
    expect(outcome).toMatchObject({ ok: false, code: 'invalid-target' })
    expect(requests).toHaveLength(0)
  })

  it('pages fork-head candidates until the fork owner turns up', async () => {
    const other = (number: number) =>
      summaryRow({ number, headRepositoryOwner: { login: `someone-${number}` } })
    const { driver, requests } = githubDriver([
      data({
        repository: {
          pullRequests: {
            pageInfo: { hasNextPage: true, endCursor: 'c1' },
            nodes: [other(1), other(2)],
          },
        },
      }),
      data({
        repository: {
          pullRequests: {
            pageInfo: { hasNextPage: false, endCursor: null },
            nodes: [summaryRow({ number: 42, headRepositoryOwner: { login: 'Mona' } })],
          },
        },
      }),
    ])
    const outcome = await driver.findForForkHead?.(TARGET, {
      owner: 'mona',
      ref: 'feature/thing',
      repository: 'mona/app',
    })
    expect(outcome).toMatchObject({ ok: true, value: { number: 42 } })
    expect(graphqlBody(requests[1]).variables.after).toBe('c1')
  })

  it('refuses more viewed-file marks than one call takes before reading anything', async () => {
    const { driver, requests } = githubDriver([])
    const marks = Array.from({ length: 101 }, (_value, index) => ({
      path: `f${index}.ts`,
      viewed: true,
    }))
    expect(await driver.setViewedFiles?.(TARGET, marks)).toMatchObject({
      ok: false,
      code: 'invalid-target',
      message: expect.stringContaining('at most 100'),
    })
    expect(requests).toHaveLength(0)
  })

  it('says the checks were cut when the rollup holds more pages than it reads', async () => {
    const page = data({
      repository: {
        pullRequest: {
          headRefOid: HEAD,
          commits: {
            nodes: [
              {
                commit: {
                  statusCheckRollup: {
                    state: 'SUCCESS',
                    contexts: { pageInfo: { hasNextPage: true, endCursor: 'n' }, nodes: [] },
                  },
                },
              },
            ],
          },
        },
      },
    })
    const { driver, requests } = githubDriver([page, page, page, page, page])
    expect(await driver.checks?.(TARGET)).toMatchObject({ ok: true, value: { truncated: true } })
    expect(requests).toHaveLength(5)
  })

  // A push moves the branch at once and the request seconds later: a watch must tell them apart.
  it('names where the head branch points next to the head the checks ran on', async () => {
    const { driver, requests } = githubDriver([
      data({
        repository: {
          pullRequest: {
            headRefOid: HEAD,
            headRef: { target: { oid: 'pushed0000000000' } },
            commits: { nodes: [{ commit: { statusCheckRollup: null } }] },
          },
        },
      }),
    ])

    expect(await driver.checks?.(TARGET)).toMatchObject({
      ok: true,
      value: { headCommit: HEAD, branchCommit: 'pushed0000000000' },
    })
    expect(graphqlBody(requests[0]).query).toContain('headRef { target { oid } }')
  })

  it('asks for a read credential for a read', async () => {
    const { driver, asked } = githubDriver([data({ repository: null })])
    await driver.summary(TARGET)
    expect(asked).toEqual([
      { host: 'github.com', repository: TARGET.repository, operation: 'read' },
    ])
  })
})
