import { describe, expect, it } from 'vitest'
import { json, quotaHeaders, T0 } from '../../github-api/__tests__/github-api-fake-server'
import { data, githubDriver, HEAD, TARGET } from './github-driver-fixtures'

/*
 * Approve and run on GitHub: `POST /repos/{owner}/{repo}/actions/runs/{run_id}/approve` for each
 * run of the head whose GitHub Actions suite waits (conclusion ACTION_REQUIRED). Replies follow
 * GitHub's REST docs: 201 on approval, 403 with a message when the account may not approve.
 */

function suite(
  runId: number,
  name: string,
  conclusion = 'ACTION_REQUIRED',
  slug = 'github-actions',
) {
  return {
    conclusion,
    app: { slug },
    workflowRun: {
      databaseId: runId,
      url: `https://github.com/acme/app/actions/runs/${runId}`,
      workflow: { name },
    },
  }
}

const WAITING_SUITES = [
  suite(10, 'CI'),
  suite(11, 'Lint'),
  suite(12, 'Docs', 'SUCCESS'),
  suite(13, 'Other app', 'ACTION_REQUIRED', 'acme-reviewer'),
]

function headSuites(
  headRefOid = HEAD,
  suitesOid = headRefOid,
  more = false,
  nodes: readonly object[] = WAITING_SUITES,
) {
  return data({
    repository: {
      pullRequest: {
        headRefOid,
        commits: {
          nodes: [
            {
              commit: {
                oid: suitesOid,
                checkSuites: {
                  pageInfo: { hasNextPage: more },
                  nodes,
                },
              },
            },
          ],
        },
      },
    },
  })
}

const APPROVED = () => new Response(null, { status: 201 })
const FORBIDDEN = () => json({ message: 'Must have admin rights to Repository.' }, { status: 403 })

describe('approving the workflow runs that wait', () => {
  // Before github-driver-workflow-approval.ts the driver had no approveWorkflowRuns.
  it('approves each waiting GitHub Actions run of the head, one request per run', async () => {
    const { driver, requests } = githubDriver([headSuites(), APPROVED, APPROVED])

    const outcome = await driver.approveWorkflowRuns?.(TARGET, { expectedHeadCommit: HEAD })

    expect(outcome).toMatchObject({ ok: true, value: null })
    expect(outcome).not.toHaveProperty('notice')
    expect(requests.slice(1).map((request) => [request.method, request.url])).toEqual([
      ['POST', 'https://api.github.com/repos/acme/app/actions/runs/10/approve'],
      ['POST', 'https://api.github.com/repos/acme/app/actions/runs/11/approve'],
    ])
  })

  it('approves nothing when the head moved', async () => {
    const { driver, requests } = githubDriver([headSuites('f'.repeat(40))])

    const outcome = await driver.approveWorkflowRuns?.(TARGET, { expectedHeadCommit: HEAD })

    expect(outcome).toMatchObject({ ok: false, code: 'head-moved' })
    expect(requests).toHaveLength(1)
  })

  it('says which runs GitHub refused and why, beside the ones it approved', async () => {
    const { driver } = githubDriver([headSuites(), APPROVED, FORBIDDEN])

    const outcome = await driver.approveWorkflowRuns?.(TARGET, { expectedHeadCommit: HEAD })

    expect(outcome).toMatchObject({ ok: true, value: null })
    expect(outcome?.ok === true ? outcome.notice : null).toMatch(
      /^GitHub approved 1 of 2 workflow runs\. GitHub did not approve Lint: .*Must have admin rights to Repository\./u,
    )
  })

  // Hidden-app QA: one sentence per run repeated the same reason, account and source twice.
  it("answers GitHub's refusal once, naming every run it refused for that reason", async () => {
    const { driver } = githubDriver([headSuites(), FORBIDDEN, FORBIDDEN])

    const outcome = await driver.approveWorkflowRuns?.(TARGET, { expectedHeadCommit: HEAD })

    expect(outcome).toMatchObject({ ok: false, code: 'forbidden' })
    const message = outcome?.ok === false ? outcome.message : ''
    expect(message).toMatch(/^GitHub did not approve CI and Lint: .*Must have admin rights/u)
    expect(message.match(/did not approve/gu)).toHaveLength(1)
  })

  it('gives each reason its own sentence when GitHub refused runs for different ones', async () => {
    const gone = () => json({ message: 'Not Found' }, { status: 404 })
    const { driver } = githubDriver([headSuites(), FORBIDDEN, gone])

    const outcome = await driver.approveWorkflowRuns?.(TARGET, { expectedHeadCommit: HEAD })

    const message = outcome?.ok === false ? outcome.message : ''
    expect(message).toMatch(/^GitHub did not approve CI: .* GitHub did not approve Lint: /u)
  })

  // readWaitingRuns compared only headRefOid: suites read from commits(last: 1) of a newer push
  // could be approved under the pin of the head the person saw.
  it('approves nothing when the suites belong to another commit than the head', async () => {
    const { driver, requests } = githubDriver([headSuites(HEAD, 'e'.repeat(40))])

    const outcome = await driver.approveWorkflowRuns?.(TARGET, { expectedHeadCommit: HEAD })

    expect(outcome).toMatchObject({ ok: false, code: 'head-moved' })
    expect(requests).toHaveLength(1)
  })

  // A rate limit partway returned only GitHub's failure: the person never heard CI had started.
  it('names the runs GitHub approved before a rate limit stopped it', async () => {
    const spent = () =>
      json(
        { message: 'API rate limit exceeded for user ID 1.' },
        {
          status: 403,
          headers: quotaHeaders({
            resource: 'core',
            limit: 5000,
            remaining: 0,
            resetAt: T0 + 60_000,
          }),
        },
      )
    const { driver, requests } = githubDriver([headSuites(), APPROVED, spent])

    const outcome = await driver.approveWorkflowRuns?.(TARGET, { expectedHeadCommit: HEAD })

    expect(outcome).toMatchObject({ ok: false, code: 'rate-limited' })
    expect(outcome?.ok === false ? outcome.message : '').toMatch(
      /GitHub had already approved CI\.$/u,
    )
    expect(requests).toHaveLength(3)
  })

  // checkSuites(first: 100) carried no page info, so a run past the first 100 suites went unsaid.
  it('says to look on GitHub when the head has more suites than were read', async () => {
    const { driver } = githubDriver([headSuites(HEAD, HEAD, true), APPROVED, APPROVED])

    const outcome = await driver.approveWorkflowRuns?.(TARGET, { expectedHeadCommit: HEAD })

    expect(outcome).toMatchObject({ ok: true, notice: expect.stringContaining('look on GitHub') })
  })

  // approveWorkflowRuns returned NOTHING_WAITS without withCutNotice: past 100 suites a run that
  // still waits could go unsaid.
  it('says to look on GitHub when it saw no waiting run but the suites were cut', async () => {
    const { driver, requests } = githubDriver([
      headSuites(HEAD, HEAD, true, [suite(12, 'Docs', 'SUCCESS')]),
    ])

    const outcome = await driver.approveWorkflowRuns?.(TARGET, { expectedHeadCommit: HEAD })

    expect(outcome).toMatchObject({
      ok: true,
      notice: expect.stringMatching(/^No workflow run of this head waits .* look on GitHub/u),
    })
    expect(requests).toHaveLength(1)
  })
})
