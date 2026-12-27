import { describe, expect, it } from 'vitest'
import { createGitlabChangeRequests } from '../gitlab-change-request-driver'
import {
  data,
  fakeGlab,
  type GlabReply,
  HEAD,
  HOST,
  http,
  methodOf,
  ok,
  pathOf,
  PROJECT,
  TARGET,
} from './gitlab-driver-fixtures'

function gitlab(replies: readonly GlabReply[]) {
  const fake = fakeGlab(replies)
  return { ...fake, driver: createGitlabChangeRequests({ glab: fake.glab }).driver }
}

function job(id: number, overrides: object = {}) {
  return {
    id: `gid://gitlab/Ci::Build/${id}`,
    name: `job-${id}`,
    status: 'SUCCESS',
    allowFailure: false,
    webPath: `/acme/platform/app/-/jobs/${id}`,
    startedAt: '2027-01-01T10:00:00Z',
    finishedAt: '2027-01-01T10:05:00Z',
    stage: { name: 'test' },
    ...overrides,
  }
}

function checksData(jobs: unknown[], overrides: object = {}, required: boolean | null = true) {
  return data({
    project: {
      onlyAllowMergeIfPipelineSucceeds: required,
      mergeRequest: {
        diffHeadSha: HEAD,
        headPipeline: {
          id: 'gid://gitlab/Ci::Pipeline/500',
          iid: '42',
          status: 'FAILED',
          path: '/acme/platform/app/-/pipelines/500',
          startedAt: '2027-01-01T10:00:00Z',
          finishedAt: null,
          jobs: { pageInfo: { hasNextPage: false }, nodes: jobs },
          ...overrides,
        },
      },
    },
  })
}

function status(id: number, overrides: object = {}) {
  return {
    id,
    name: `external-${id}`,
    status: 'success',
    target_url: 'https://ci.example.com/build/1',
    description: 'Passed',
    started_at: null,
    finished_at: null,
    ...overrides,
  }
}

describe('GitLab checks', () => {
  it('lists the head pipeline, its jobs and the statuses of other pipelines', async () => {
    const { driver, calls } = gitlab([
      checksData([
        job(91, { status: 'FAILED' }),
        job(92, { status: 'FAILED', allowFailure: true }),
      ]),
      ok([
        status(7),
        status(8, { status: 'running', description: null }),
        // The job's own status, which every CI job also is, in the head pipeline.
        status(91, { name: 'job-91', target_url: null, pipeline_id: 500 }),
      ]),
    ])
    const checks = await driver.checks?.(TARGET)
    expect(pathOf(calls[1])).toBe(
      `${PROJECT}/repository/commits/${HEAD}/statuses?all=false&per_page=100`,
    )
    expect(checks).toEqual({
      ok: true,
      value: {
        headCommit: HEAD,
        state: 'failing',
        checks: [
          {
            id: 'pipeline:500',
            name: 'Pipeline #42',
            status: 'failed',
            url: `https://${HOST}/acme/platform/app/-/pipelines/500`,
            required: true,
            startedAt: '2027-01-01T10:00:00Z',
            // A pipeline re-runs; its log is its jobs'.
            hasLog: false,
            rerunnable: true,
          },
          {
            id: 'job:91',
            name: 'job-91',
            status: 'failed',
            url: `https://${HOST}/acme/platform/app/-/jobs/91`,
            required: true,
            description: 'test',
            startedAt: '2027-01-01T10:00:00Z',
            completedAt: '2027-01-01T10:05:00Z',
            hasLog: true,
            rerunnable: true,
          },
          expect.objectContaining({
            id: 'job:92',
            required: false,
            description: 'Allowed to fail',
          }),
          {
            id: 'status:7',
            name: 'external-7',
            status: 'passed',
            url: 'https://ci.example.com/build/1',
            description: 'Passed',
            hasLog: false,
            rerunnable: false,
          },
          {
            id: 'status:8',
            name: 'external-8',
            status: 'pending',
            url: 'https://ci.example.com/build/1',
            hasLog: false,
            rerunnable: false,
          },
        ],
      },
    })
  })

  it('reads a request with no pipeline as no checks, and marks a long job list truncated', async () => {
    const { driver } = gitlab([
      data({
        project: {
          onlyAllowMergeIfPipelineSucceeds: false,
          mergeRequest: { diffHeadSha: HEAD, headPipeline: null },
        },
      }),
      ok([]),
      checksData(
        [job(1)],
        { status: 'RUNNING', jobs: { pageInfo: { hasNextPage: true }, nodes: [job(1)] } },
        false,
      ),
      ok([]),
    ])
    expect(await driver.checks?.(TARGET)).toEqual({
      ok: true,
      value: { headCommit: HEAD, state: 'none', checks: [] },
    })
    expect(await driver.checks?.(TARGET)).toMatchObject({
      ok: true,
      value: {
        state: 'pending',
        truncated: true,
        checks: [{ id: 'pipeline:500' }, { id: 'job:1', required: false }],
      },
    })
  })

  // gitlab-driver-checks.ts gave the pipeline row `required` only when the project needs a passing
  // pipeline, so with the setting off the merge box said GitLab had not said whether it is required.
  it.each([
    [true, { required: true }, { required: true }, { required: false }],
    [false, { required: false }, { required: false }, { required: false }],
    [null, {}, {}, { required: false }],
  ])('says whether each row is required when the setting is %s', async (setting, ...rows) => {
    const [pipeline, needed, allowed] = rows
    const { driver } = gitlab([
      checksData([job(1), job(2, { allowFailure: true })], {}, setting),
      ok([]),
    ])
    const read = await driver.checks?.(TARGET)
    const checks = read?.ok ? read.value.checks : []

    expect(checks.map((row) => ('required' in row ? { required: row.required } : {}))).toEqual([
      pipeline,
      needed,
      allowed,
    ])
  })

  it('keeps the pipeline when the statuses are hidden from the account, and says the list may be short', async () => {
    const { driver } = gitlab([checksData([job(1)]), http(403, { message: '403 Forbidden' })])
    expect(await driver.checks?.(TARGET)).toMatchObject({ ok: true, value: { truncated: true } })
  })

  it('fails the read when glab is signed out', async () => {
    const { driver } = gitlab([checksData([job(1)]), http(401, { message: '401 Unauthorized' })])
    expect(await driver.checks?.(TARGET)).toMatchObject({ ok: false, code: 'not-authenticated' })
  })
})

describe('GitLab check logs', () => {
  it("reads the last lines of a job's trace without colour codes or section markers", async () => {
    const trace =
      'section_start:1700000000:step_script\r\u001b[0Kone\n\u001b[32;1mtwo\u001b[0;m\nthree\nsection_end:1700000001:step_script\r\u001b[0K\n'
    const { driver, calls } = gitlab([
      ok({ id: 91, name: 'test', web_url: `https://${HOST}/acme/platform/app/-/jobs/91` }),
      http(200, trace, { 'Content-Type': 'text/plain' }),
    ])
    expect(await driver.checkLogs?.(TARGET, { checkIds: ['job:91'], tailLines: 2 })).toEqual({
      ok: true,
      value: [
        {
          checkId: 'job:91',
          name: 'test',
          url: `https://${HOST}/acme/platform/app/-/jobs/91`,
          log: 'two\nthree',
          truncated: true,
          detail: null,
        },
      ],
    })
    expect(calls.map(pathOf)).toEqual([`${PROJECT}/jobs/91`, `${PROJECT}/jobs/91/trace`])
  })

  it('answers no log for a status, the pipeline row, a foreign id and a job GitLab will not show', async () => {
    const { driver } = gitlab([http(404, { message: '404 Not found' })])
    const logs = await driver.checkLogs?.(TARGET, {
      checkIds: ['status:7', 'pipeline:500', 'job:../1', 'job:5'],
      tailLines: 10,
    })
    expect(logs).toMatchObject({
      ok: true,
      value: [
        { checkId: 'status:7', log: null },
        { checkId: 'pipeline:500', log: null },
        { checkId: 'job:../1', log: null, detail: 'This is not a check of this merge request.' },
        { checkId: 'job:5', log: null, detail: '404 Not found' },
      ],
    })
  })
})

describe('GitLab check re-runs', () => {
  it('retries a job and the pipeline, and refuses an external status', async () => {
    const { driver, calls } = gitlab([
      http(201, { id: 93 }),
      http(201, { id: 500 }),
      http(403, { message: '403 Forbidden' }),
    ])
    const reruns = await driver.rerunChecks?.(TARGET, {
      checkIds: ['job:91', 'pipeline:500', 'status:7', 'job:92'],
    })
    expect(reruns).toMatchObject({
      ok: true,
      value: [
        { checkId: 'job:91', rerun: true, detail: null },
        { checkId: 'pipeline:500', rerun: true, detail: null },
        { checkId: 'status:7', rerun: false },
        { checkId: 'job:92', rerun: false },
      ],
    })
    expect(calls.map((call) => `${methodOf(call)} ${pathOf(call)}`)).toEqual([
      `POST ${PROJECT}/jobs/91/retry`,
      `POST ${PROJECT}/pipelines/500/retry`,
      `POST ${PROJECT}/jobs/92/retry`,
    ])
  })

  it('rerunChecks keeps the checks already re-run when a later one is rate limited', async () => {
    const limited = http(429, { message: '429 Too Many Requests' })
    const { driver, calls } = gitlab([http(201, { id: 93 }), limited])
    const detail = `GitLab at ${HOST} limits how often it is called. 429 Too Many Requests`
    expect(await driver.rerunChecks?.(TARGET, { checkIds: ['job:1', 'job:2', 'job:3'] })).toEqual({
      ok: true,
      value: [
        { checkId: 'job:1', rerun: true, detail: null },
        { checkId: 'job:2', rerun: false, detail },
        { checkId: 'job:3', rerun: false, detail },
      ],
    })
    expect(calls).toHaveLength(2)
  })

  it('stops at a signed-out glab without trying the rest', async () => {
    // A signed-out glab calls anonymously: the retry answers 401, and so does no viewer.
    const { driver, calls } = gitlab([
      http(401, { message: '401 Unauthorized' }),
      data({ currentUser: null }),
    ])
    expect(await driver.rerunChecks?.(TARGET, { checkIds: ['job:1', 'job:2'] })).toMatchObject({
      ok: false,
      code: 'not-authenticated',
    })
    expect(calls).toHaveLength(2)
  })
})
