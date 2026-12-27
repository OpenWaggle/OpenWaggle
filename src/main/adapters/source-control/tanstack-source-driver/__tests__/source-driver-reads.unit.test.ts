import { describe, expect, it } from 'vitest'
import { TANSTACK_SOURCE_CHANGE_REQUEST_CAPABILITIES } from '../tanstack-source-change-request-driver'
import {
  BASE,
  HEAD,
  HOST,
  pathOf,
  refusal,
  reply,
  REPOSITORY,
  T0,
  TARGET,
} from './source-fake-server'
import { checkRuns, files, mergeChecks, pull, pullRow, sourceDriver } from './source-replies'

describe('TanStack Source driver reads', () => {
  it('reads the viewer from /user', async () => {
    const { driver } = sourceDriver([reply({ id: 'u1', username: 'mona', email: 'm@example.com' })])

    expect(await driver.viewer(TARGET)).toEqual({
      ok: true,
      value: { login: 'mona' },
      account: 'mona',
    })
  })

  it('reads a summary with its head checks and its GitHub branch name', async () => {
    const { driver, requests } = sourceDriver([
      reply(pull()),
      reply(checkRuns()),
      reply(mergeChecks()),
    ])

    const outcome = await driver.summary(TARGET)

    expect(outcome).toMatchObject({
      ok: true,
      value: {
        number: 7,
        url: `https://${HOST}/@acme/app/pull/7`,
        baseRef: 'main',
        headRef: 'feature/thing',
        state: 'open',
        headCommit: HEAD,
        author: 'mona',
        reviewDecision: 'unknown',
        mergeability: 'mergeable',
        checksState: 'failing',
        updatedAt: new Date(T0 + 60_000).toISOString(),
        labels: [{ name: 'bug' }],
      },
    })
    expect(requests.map(pathOf)).toEqual([
      '/repos/acme/app/pulls/7',
      `/repos/acme/app/check-runs?sha=${HEAD}`,
      '/repos/acme/app/pulls/7/checks',
    ])
  })

  // source-driver-pull.ts `headRepositoryFields` read `headRepo` alone, which names the base for a
  // request synced from a GitHub fork, so the fork's head was taken for a branch of the base.
  it.each([
    ['a GitHub fork', 'AndreL98:fix/thing', { crossRepository: true, headOwner: 'AndreL98' }],
    ['the same repository', 'fix/thing', { crossRepository: false }],
    ['its owner, in another case', 'ACME:fix/thing', { crossRepository: false }],
  ])(
    'reads a synced request from %s by the owner in its GitHub label',
    async (_case, label, fields) => {
      const synced = pull({
        head: 'refs/pull/7/head',
        githubHeadLabel: label,
        headRepo: 'acme/app',
      })
      const { driver } = sourceDriver([
        reply(synced),
        reply(checkRuns()),
        reply(mergeChecks()),
        reply(files()),
      ])

      const outcome = await driver.detail(TARGET)

      expect(outcome).toMatchObject({ ok: true, value: { headRef: 'fix/thing', ...fields } })
      if (fields.crossRepository) return
      expect(outcome.ok && 'headOwner' in outcome.value).toBe(false)
    },
  )

  it('answers no-change-request when Source says the pull request is not found', async () => {
    const { driver } = sourceDriver([refusal(404, 'Pull request not found')])

    expect(await driver.summary(TARGET)).toMatchObject({ ok: false, code: 'no-change-request' })
  })

  it('reads a detail with merge availability, files, reviewers and required checks', async () => {
    const { driver } = sourceDriver([
      reply(pull({ draft: false })),
      reply(checkRuns()),
      reply(mergeChecks()),
      reply(files()),
    ])

    const outcome = await driver.detail(TARGET)

    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.value).toMatchObject({
      reference: '7',
      body: 'It adds the thing.',
      changedFiles: 2,
      additions: 11,
      deletions: 1,
      merge: { allowed: true, reason: null, methods: ['merge', 'squash', 'rebase'] },
      requestedReviewers: [{ login: 'hubot' }],
      autoMerge: { enabled: false, method: null },
      behindBase: true,
      baseCommit: BASE,
      crossRepository: false,
    })
    expect(outcome.value.checks).toEqual([
      {
        name: 'test',
        status: 'failed',
        url: `https://${HOST}/@acme/app/ci/runs/run-5/jobs/test`,
      },
      { name: 'Lint', status: 'passed', url: 'https://github.com/acme/app/actions/runs/9/job/12' },
    ])
  })

  it('says why a detail may not merge, in Source words', async () => {
    const refusalText = 'Required check github:Lint failed.'
    const { driver } = sourceDriver([
      reply(pull({ autoMerge: { method: 'squash' } })),
      reply([]),
      reply(mergeChecks({ mayMerge: false, refusal: refusalText })),
      refusal(500, 'busy'),
    ])

    const outcome = await driver.detail(TARGET)

    expect(outcome).toMatchObject({
      ok: true,
      value: {
        merge: { allowed: false, reason: refusalText, methods: ['merge', 'squash', 'rebase'] },
        autoMerge: { enabled: true, method: 'squash' },
        additions: null,
        files: [],
      },
    })
  })

  it('leaves auto-merge out of a detail when Source does not say', async () => {
    const { autoMerge: _absent, ...withoutAutoMerge } = pull()
    const { driver } = sourceDriver([
      reply(withoutAutoMerge),
      reply([]),
      reply(mergeChecks()),
      reply(files()),
    ])

    const outcome = await driver.detail(TARGET)

    expect(outcome.ok && 'autoMerge' in outcome.value).toBe(false)
  })

  it('lists merged requests from the closed ones and pages by its own cursor', async () => {
    const rows = [
      pullRow({ number: 9, state: 'merged' }),
      pullRow({ number: 8, state: 'closed' }),
      pullRow({ number: 6, state: 'merged' }),
      pullRow({ number: 5, state: 'merged' }),
    ]
    const { driver, requests } = sourceDriver([
      reply({ items: rows, next: '5' }),
      reply({ items: rows, next: '5' }),
      reply({ items: [pullRow({ number: 4, state: 'merged' })], next: null }),
    ])

    const first = await driver.list({ target: TARGET, state: 'merged', limit: 2 })
    expect(first.ok && first.value.items.map((item) => item.number)).toEqual([9, 6])
    const cursor = first.ok ? (first.value.nextCursor ?? undefined) : undefined
    const second = await driver.list({
      target: TARGET,
      state: 'merged',
      limit: 2,
      ...(cursor === undefined ? {} : { cursor }),
    })

    expect(second.ok && second.value.items.map((item) => item.number)).toEqual([5, 4])
    expect(second.ok && second.value.nextCursor).toBeNull()
    expect(requests.map(pathOf)).toEqual([
      '/repos/acme/app/pulls?state=closed',
      '/repos/acme/app/pulls?state=closed',
      '/repos/acme/app/pulls?state=closed&cursor=5',
    ])
  })

  it('refuses a list cursor it did not give out', async () => {
    const { driver, requests } = sourceDriver([])

    expect(
      await driver.list({ target: TARGET, state: 'open', limit: 5, cursor: 'x' }),
    ).toMatchObject({
      ok: false,
      code: 'invalid-target',
    })
    expect(requests).toHaveLength(0)
  })

  it('lists requests involving the viewer through search, merged newest first and filtered', async () => {
    const row = (repo: string, number: number, updatedAt: number, labels: string[] = []) => ({
      repo,
      number,
      kind: 'pull',
      title: `Change ${number}`,
      state: 'open',
      author: 'mona',
      labels,
      draft: false,
      updatedAt,
      htmlUrl: `https://${HOST}/@${repo}/pull/${number}`,
    })
    const { driver, requests, asked } = sourceDriver([
      reply([row('acme/app', 1, T0 + 2, ['bug', 'ui']), row('acme/web', 2, T0 + 5, ['bug'])]),
      reply([row('acme/app', 3, T0 + 9, ['bug', 'ui']), row('acme/app', 1, T0 + 2, ['bug', 'ui'])]),
    ])

    const outcome = await driver.listInvolvingViewer?.({
      target: { provider: 'tanstack-source', host: HOST },
      involvement: 'mine',
      state: 'open',
      limit: 1,
      filters: { labels: ['bug', 'ui'], repositories: ['acme/app'] },
    })

    expect(outcome).toMatchObject({
      ok: true,
      value: {
        items: [{ number: 3, repository: { owner: 'acme', repository: 'app' }, baseRef: '' }],
        totalCount: 2,
      },
    })
    expect(outcome?.ok && outcome.value.nextCursor).toBe(JSON.stringify({ v: 1, offset: 1 }))
    expect(requests.map(pathOf)).toEqual([
      '/search/issues?kind=pull&state=open&limit=100&author=%40me&label=bug&owner=acme',
      '/search/issues?kind=pull&state=open&limit=100&assignee=%40me&label=bug&owner=acme',
    ])
    expect(asked).toEqual([{ host: HOST, repository: null, operation: 'read' }])
  })

  it('reads the default branch and finds the request of a branch, the open one first', async () => {
    const { driver, requests } = sourceDriver([
      reply({ owner: 'acme', name: 'app', defaultBranch: 'trunk', empty: false }),
      reply({
        items: [
          pullRow({ number: 12, state: 'merged', head: 'feature/thing', githubHeadLabel: null }),
          pullRow({ number: 7 }),
          pullRow({ number: 3, head: 'feature/thing-2', githubHeadLabel: null }),
        ],
        next: null,
      }),
    ])

    expect(await driver.defaultBranch?.(TARGET)).toMatchObject({ ok: true, value: 'trunk' })
    expect(await driver.findForBranch?.(REPOSITORY_TARGET, 'feature/thing')).toMatchObject({
      ok: true,
      value: { number: 7, headRef: 'feature/thing' },
    })
    expect(pathOf(requests[1])).toBe('/repos/acme/app/pulls?state=all&head=feature%2Fthing')
  })

  it('answers no-change-request for a branch with no request', async () => {
    const { driver } = sourceDriver([reply({ items: [], next: null })])

    expect(await driver.findForBranch?.(REPOSITORY_TARGET, 'nothing')).toMatchObject({
      ok: false,
      code: 'no-change-request',
    })
  })

  it('declares exactly the capabilities it implements', () => {
    const { driver } = sourceDriver([])
    expect(driver.id).toBe('tanstack-source')
    expect(TANSTACK_SOURCE_CHANGE_REQUEST_CAPABILITIES.viewerPermissions).toBe(false)
    expect(driver.permissions).toBeUndefined()
    expect(TANSTACK_SOURCE_CHANGE_REQUEST_CAPABILITIES.forkLookups).toBe(false)
    expect(driver.forkParent).toBeUndefined()
    expect(TANSTACK_SOURCE_CHANGE_REQUEST_CAPABILITIES.checkout).toBe(false)
    expect(driver.checkout).toBeUndefined()
  })

  it('checks a token for Settings with one /user read', async () => {
    const { tokenLogin, requests } = sourceDriver([
      reply({ username: 'mona' }),
      refusal(401, 'Bad token'),
    ])

    expect(await tokenLogin(HOST, 'tsp_given')).toEqual({ ok: true, login: 'mona' })
    expect(requests[0]?.headers.get('authorization')).toBe('Bearer tsp_given')
    expect(await tokenLogin(HOST, 'tsp_given')).toEqual({
      ok: false,
      message: 'This token is unknown, revoked or expired.',
    })
  })
})

const REPOSITORY_TARGET = { repository: REPOSITORY }
