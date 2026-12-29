import { describe, expect, it } from 'vitest'
import {
  checkRun,
  data,
  detailRow,
  githubDriver,
  graphqlBody,
  HEAD,
  TARGET,
} from './github-driver-fixtures'

/*
 * Workflow runs that wait for a maintainer's approval. The suites are shaped from a live read of
 * OpenWaggle/OpenWaggle (commit 430fe47, December 2026): the waiting run had a GitHub Actions
 * suite with the conclusion ACTION_REQUIRED and no check run, and the rollup said SUCCESS.
 */

const WAITING_RUN = 52176783480

function suite(slug: string, conclusion: string | null, runId: number | null, name = 'CI') {
  return {
    conclusion,
    app: { slug },
    workflowRun:
      runId === null
        ? null
        : {
            databaseId: runId,
            url: `https://github.com/acme/app/actions/runs/${runId}`,
            workflow: { name },
          },
  }
}

const SUITES = {
  nodes: [
    suite('cloudflare-workers-and-pages', 'SUCCESS', null),
    suite('sentry', null, null),
    suite('github-actions', 'SUCCESS', 9),
    suite('github-actions', 'ACTION_REQUIRED', WAITING_RUN, 'Performance Gate'),
    // Another app's suite that asks for action is not a workflow run waiting for approval.
    suite('acme-reviewer', 'ACTION_REQUIRED', null),
  ],
}

function checksReply(rollup: object | null, extra: object = {}) {
  return data({
    repository: {
      pullRequest: {
        headRefOid: HEAD,
        isCrossRepository: true,
        headRepositoryOwner: { login: 'mona-fork' },
        author: { login: 'mona' },
        commits: { nodes: [{ commit: { checkSuites: SUITES, statusCheckRollup: rollup } }] },
        ...extra,
      },
    },
  })
}

function rollup(nodes: readonly object[], state = 'SUCCESS') {
  return { state, contexts: { pageInfo: { hasNextPage: false, endCursor: null }, nodes } }
}

const WAITING_CHECK = {
  id: `workflow-run:${WAITING_RUN}`,
  name: 'Performance Gate',
  status: 'pending',
  url: `https://github.com/acme/app/actions/runs/${WAITING_RUN}`,
  hasLog: false,
  rerunnable: false,
  waitingOn: { kind: 'workflow-approval', author: 'mona-fork' },
}

describe('GitHub workflow runs waiting for approval', () => {
  // Before github-driver-workflow-runs.ts the checks read listed only the rollup: the waiting run
  // was missing and the head read as passing.
  it('lists a waiting run as a pending check and the head as pending, naming the fork owner', async () => {
    const { driver, requests } = githubDriver([checksReply(rollup([checkRun()]))])

    const outcome = await driver.checks?.(TARGET)

    expect(outcome).toMatchObject({
      ok: true,
      value: {
        state: 'pending',
        checks: [{ id: 'check-run:101', status: 'passed' }, WAITING_CHECK],
      },
    })
    expect(graphqlBody(requests[0]).query).toContain('checkSuites(first: 100)')
  })

  it('reads the waiting runs of a head whose rollup lists nothing', async () => {
    const { driver } = githubDriver([checksReply(null)])

    const outcome = await driver.checks?.(TARGET)

    expect(outcome).toMatchObject({
      ok: true,
      value: { state: 'pending', checks: [WAITING_CHECK] },
    })
  })

  it("names the request's author when the head is in the same repository", async () => {
    const { driver } = githubDriver([
      checksReply(null, { isCrossRepository: false, headRepositoryOwner: { login: 'acme' } }),
    ])

    const outcome = await driver.checks?.(TARGET)

    expect(outcome).toMatchObject({
      ok: true,
      value: { checks: [{ waitingOn: { kind: 'workflow-approval', author: 'mona' } }] },
    })
  })

  it("keeps a failing head failing and an app's ACTION_REQUIRED check run failed", async () => {
    const { driver } = githubDriver([
      checksReply(rollup([checkRun({ conclusion: 'ACTION_REQUIRED' })], 'FAILURE')),
    ])

    const outcome = await driver.checks?.(TARGET)

    expect(outcome).toMatchObject({
      ok: true,
      value: {
        state: 'failing',
        checks: [{ id: 'check-run:101', status: 'failed' }, WAITING_CHECK],
      },
    })
    expect(outcome?.ok === true && outcome.value.checks[0]?.waitingOn).toBeUndefined()
  })

  it("carries the wait into the request's detail", async () => {
    const { driver } = githubDriver([
      data({
        repository: {
          pullRequest: detailRow({
            isCrossRepository: true,
            headRepositoryOwner: { login: 'mona-fork' },
            commits: {
              nodes: [
                {
                  commit: {
                    checkSuites: SUITES,
                    statusCheckRollup: { state: 'SUCCESS', contexts: { nodes: [checkRun()] } },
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
        checksState: 'pending',
        checks: [
          { name: 'CI / unit', status: 'passed' },
          {
            name: 'Performance Gate',
            status: 'pending',
            waitingOn: { kind: 'workflow-approval', author: 'mona-fork' },
          },
        ],
      },
    })
  })

  it('neither re-runs a waiting run nor reads a log it does not have', async () => {
    const { driver, requests } = githubDriver([checksReply(rollup([])), checksReply(rollup([]))])
    const id = `workflow-run:${WAITING_RUN}`
    const note =
      'This workflow run has not started: it waits for a maintainer to approve it on GitHub.'

    const rerun = await driver.rerunChecks?.(TARGET, { checkIds: [id] })
    const logs = await driver.checkLogs?.(TARGET, { checkIds: [id], tailLines: 10 })

    expect(rerun).toMatchObject({ ok: true, value: [{ checkId: id, rerun: false, detail: note }] })
    expect(logs).toMatchObject({ ok: true, value: [{ checkId: id, log: null, detail: note }] })
    expect(
      requests.every((request) => request.method === 'POST' && request.url.endsWith('/graphql')),
    ).toBe(true)
  })

  // Pages after the first asked for the suites again; a cut list of suites was not flagged.
  it('reads the suites with the first page only, and flags a head with more of them', async () => {
    const more = { pageInfo: { hasNextPage: true }, nodes: SUITES.nodes }
    const firstPage = {
      state: 'SUCCESS',
      contexts: { pageInfo: { hasNextPage: true, endCursor: 'c1' }, nodes: [checkRun()] },
    }
    const pullRequest = (commit: object) =>
      data({
        repository: {
          pullRequest: {
            headRefOid: HEAD,
            isCrossRepository: true,
            headRepositoryOwner: { login: 'mona-fork' },
            author: { login: 'mona' },
            commits: { nodes: [{ commit }] },
          },
        },
      })
    const { driver, requests } = githubDriver([
      pullRequest({ checkSuites: more, statusCheckRollup: firstPage }),
      pullRequest({ statusCheckRollup: rollup([]) }),
    ])

    const checks = await driver.checks?.(TARGET)

    expect(checks).toMatchObject({ ok: true, value: { truncated: true } })
    expect(graphqlBody(requests[0]).variables).toMatchObject({ suites: true, after: null })
    expect(graphqlBody(requests[1]).variables).toMatchObject({ suites: false, after: 'c1' })
    expect(graphqlBody(requests[0]).query).toContain(
      'checkSuites(first: 100) @include(if: $suites)',
    )
  })

  // selectChecks said a missing id was past the first checks of the rollup, though only the suites
  // had been cut.
  it('says a missing check may be a run past the suites read when only the suites were cut', async () => {
    const more = { pageInfo: { hasNextPage: true }, nodes: SUITES.nodes }
    const reply = data({
      repository: {
        pullRequest: {
          headRefOid: HEAD,
          author: { login: 'mona' },
          commits: { nodes: [{ commit: { checkSuites: more, statusCheckRollup: rollup([]) } }] },
        },
      },
    })
    const { driver } = githubDriver([reply])

    const logs = await driver.checkLogs?.(TARGET, { checkIds: ['workflow-run:1'], tailLines: 10 })

    expect(logs).toMatchObject({
      ok: false,
      code: 'not-found',
      message:
        'The head commit has no check workflow-run:1, or it is a workflow run past the first 100 check suites OpenWaggle reads. Read the checks again.',
    })
  })
})
