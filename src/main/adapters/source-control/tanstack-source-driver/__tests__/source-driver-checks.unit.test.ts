import { describe, expect, it } from 'vitest'
import { bodyOf, HEAD, HOST, pathOf, refusal, reply, T0, TARGET } from './source-fake-server'
import { checkRuns, mergeChecks, pull, sourceDriver } from './source-replies'

/*
 * The check runs and merge checks are cut down from live replies; the CI run shapes come from
 * Source's API reference, since the repository read live runs no Source CI.
 */

const CI_RUNS = {
  items: [
    { id: 'run-5', workflow: 'ci', headSha: HEAD, createdAt: T0, htmlUrl: `https://${HOST}/r/5` },
    {
      id: 'run-4',
      workflow: 'ci',
      headSha: 'old',
      createdAt: T0 - 1,
      htmlUrl: `https://${HOST}/r/4`,
    },
  ],
  next: null,
}

const CI_RUN = {
  id: 'run-5',
  jobs: [
    { key: 'test (shard: 1)', name: 'test', jobId: 'job-11', attempt: 2, status: 'completed' },
  ],
}

/** The four reads every checks read makes, in the order they go out. */
function headReplies(runs: unknown = checkRuns()) {
  return [
    reply(pull()),
    reply(runs),
    reply(mergeChecks({ checks: [{ name: 'ci/test', state: 'failed' }] })),
    reply(CI_RUNS),
    reply(CI_RUN),
  ]
}

describe('TanStack Source checks', () => {
  it('reads the head checks with the workflow in a Source job name, newest run of each name', async () => {
    const rerun = { ...checkRuns()[1], conclusion: 'failure', startedAt: T0 + 60_000 }
    const superseded = {
      ...checkRuns()[0],
      jobId: 'job-9',
      view: 'superseded',
      conclusion: 'success',
    }
    const { driver, requests } = sourceDriver(headReplies([...checkRuns(), rerun, superseded]))

    const outcome = await driver.checks?.(TARGET)

    expect(outcome).toMatchObject({
      ok: true,
      value: {
        headCommit: HEAD,
        state: 'failing',
        truncated: false,
        checks: [
          {
            id: 'job:job-11',
            name: 'ci/test',
            status: 'failed',
            required: true,
            description: '2 tests failed',
            startedAt: new Date(T0).toISOString(),
          },
          { id: 'check:github:Lint', name: 'Lint', status: 'failed', required: false },
        ],
      },
    })
    expect(requests.map(pathOf)).toEqual([
      '/repos/acme/app/pulls/7',
      `/repos/acme/app/check-runs?sha=${HEAD}`,
      '/repos/acme/app/pulls/7/checks',
      '/repos/acme/app/ci/runs?pull=7&limit=30',
      '/repos/acme/app/ci/runs/run-5',
    ])
  })

  it('reads the tail of a Source job log by line range and says why a GitHub check has none', async () => {
    const { driver, requests } = sourceDriver([
      ...headReplies(),
      () =>
        new Response('line 1\n', {
          headers: {
            'content-type': 'text/plain; charset=utf-8',
            'x-log-steps': JSON.stringify([
              { name: 'a', lines: 40 },
              { name: 'b', lines: 60 },
            ]),
          },
        }),
      () =>
        new Response('\u001b[31mline 98\u001b[0m\nline 99\nline 100\n', {
          headers: { 'content-type': 'text/plain; charset=utf-8' },
        }),
    ])

    const outcome = await driver.checkLogs?.(TARGET, {
      checkIds: ['job:job-11', 'check:github:Lint'],
      tailLines: 3,
    })

    expect(outcome).toMatchObject({
      ok: true,
      value: [
        { checkId: 'job:job-11', log: 'line 98\nline 99\nline 100', truncated: true, detail: null },
        {
          checkId: 'check:github:Lint',
          log: null,
          detail: expect.stringContaining('did not run on TanStack Source CI'),
        },
      ],
    })
    expect(requests.slice(5).map(pathOf)).toEqual([
      '/repos/acme/app/ci/runs/run-5/jobs/test%20(shard%3A%201)/logs?from=1&to=1',
      '/repos/acme/app/ci/runs/run-5/jobs/test%20(shard%3A%201)/logs?from=98&to=100',
    ])
    expect(requests[5]?.headers.get('accept')).toBe('text/plain')
  })

  // source-driver-context.ts `session.text` took any answer as text, a sign-in page's HTML too.
  it('shows no log when the answer is not plain text', async () => {
    const { driver } = sourceDriver([
      ...headReplies(),
      () => new Response('<html>Sign in</html>', { headers: { 'content-type': 'text/html' } }),
    ])

    const outcome = await driver.checkLogs?.(TARGET, { checkIds: ['job:job-11'], tailLines: 3 })

    expect(outcome).toMatchObject({
      ok: true,
      value: [
        { checkId: 'job:job-11', log: null, detail: expect.stringContaining('could not read') },
      ],
    })
  })

  // source-driver-checks.ts ended the sentence with "Open its page." for a check with no page.
  it('points at the page of a check from elsewhere only when the check has one', async () => {
    const [job, lint] = checkRuns()
    const linked = sourceDriver(headReplies())
    const unlinked = sourceDriver(headReplies([job, { ...lint, url: null }]))
    const input = { checkIds: ['check:github:Lint'], tailLines: 5 }

    const withPage = await linked.driver.checkLogs?.(TARGET, input)
    const withoutPage = await unlinked.driver.checkLogs?.(TARGET, input)

    expect(withPage).toMatchObject({
      ok: true,
      value: [{ detail: expect.stringMatching(/ Open its page\.$/u) }],
    })
    expect(withoutPage).toMatchObject({
      ok: true,
      value: [
        {
          url: null,
          detail:
            'This check did not run on TanStack Source CI, which keeps no log or re-run of it.',
        },
      ],
    })
  })

  it('answers why a log is missing, and fails the call when the account is refused', async () => {
    const missing = sourceDriver([...headReplies(), refusal(404, 'No log')])
    expect(
      await missing.driver.checkLogs?.(TARGET, { checkIds: ['job:job-11'], tailLines: 5 }),
    ).toMatchObject({
      ok: true,
      value: [{ log: null, detail: expect.stringContaining('keeps no log') }],
    })

    const limited = sourceDriver([...headReplies(), refusal(429, 'Try again in 30 seconds.')])
    expect(
      await limited.driver.checkLogs?.(TARGET, { checkIds: ['job:job-11'], tailLines: 5 }),
    ).toMatchObject({
      ok: false,
      code: 'rate-limited',
    })
  })

  it('refuses a check id the head does not have', async () => {
    const { driver } = sourceDriver(headReplies())

    expect(
      await driver.checkLogs?.(TARGET, { checkIds: ['job:nope'], tailLines: 5 }),
    ).toMatchObject({
      ok: false,
      code: 'not-found',
    })
  })

  it('re-runs a Source job by its key and attempt, with a write credential, and not a GitHub check', async () => {
    const { driver, requests, asked } = sourceDriver([
      ...headReplies(),
      reply({ id: 'run-5', jobs: [] }),
    ])

    const outcome = await driver.rerunChecks?.(TARGET, {
      checkIds: ['job:job-11', 'check:github:Lint'],
    })

    expect(outcome).toMatchObject({
      ok: true,
      value: [
        { checkId: 'job:job-11', rerun: true, detail: null },
        {
          checkId: 'check:github:Lint',
          rerun: false,
          detail: expect.stringContaining('TanStack Source CI'),
        },
      ],
    })
    expect(requests[5]?.method).toBe('POST')
    expect(pathOf(requests[5])).toBe('/repos/acme/app/ci/runs/run-5/jobs/rerun')
    expect(bodyOf(requests[5])).toEqual({ job: 'test (shard: 1)', attempt: 2 })
    expect(asked[0]?.operation).toBe('write')
  })

  it('says why Source refused a re-run without failing the others', async () => {
    const { driver } = sourceDriver([...headReplies(), refusal(422, 'The job is still running')])

    expect(await driver.rerunChecks?.(TARGET, { checkIds: ['job:job-11'] })).toMatchObject({
      ok: true,
      value: [{ rerun: false, detail: expect.stringContaining('The job is still running') }],
    })
  })
})
