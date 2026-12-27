import { decodeUnknownResult, Schema } from '@shared/schema'
import type { ChangeRequestTarget } from '@shared/types/change-request-driver'
import {
  type ChangeRequestCheck,
  type ChangeRequestCheckLog,
  type ChangeRequestCheckRerun,
  type ChangeRequestChecks,
  changeRequestChecksState,
} from '@shared/types/change-request-hosted'
import type {
  ChangeRequestCheckLogInput,
  ChangeRequestCheckSelection,
} from '../../../ports/change-request-driver'
import * as Result from 'effect/Result'
import { parseJsonBody } from '../github-api/github-api-response'
import { ACCOUNT_FAILURES } from '../change-request-driver-support'
import { driverFailure } from '../github-driver/github-driver-failure'
import { jobIdOf, type SourceCiJob, toChecks } from './source-driver-check-runs'
import { ok, readPages, repoPath, type SourceSession } from './source-driver-context'
import { pullPath, readPull } from './source-driver-reads'
import { CheckRunsSchema, MergeChecksSchema } from './source-driver-schemas'

/*
 * The head's checks, the logs of its Source CI jobs and their re-runs. A check synced from
 * GitHub has no log or re-run here. A Source job's log and re-run are addressed by its run and
 * key, which only the head's CI runs name, so those are read beside the check runs: the
 * pull request's runs newest first, 30 a page, up to `MAX_RUN_PAGES` pages, and the jobs of at
 * most `MAX_RUNS` of them at the head.
 */

const RUNS_PAGE = 30
const MAX_RUN_PAGES = 3
const MAX_RUNS = 12
const MAX_LOGS = 10
/** Bytes of a log tail the driver keeps, as the GitHub driver does. */
const LOG_TAIL_BYTES = 512 * 1024
const ESCAPE_CODE = 27
/** Terminal colour codes, which CI logs keep. */
const ANSI = new RegExp(`${String.fromCharCode(ESCAPE_CODE)}\\[[0-9;?]*[ -/]*[@-~]`, 'gu')

const CiRunsSchema = Schema.Struct({
  items: Schema.Array(
    Schema.Struct({ id: Schema.String, workflow: Schema.String, headSha: Schema.String }),
  ),
  next: Schema.NullOr(Schema.String),
})

const CiRunSchema = Schema.Struct({
  id: Schema.String,
  jobs: Schema.Array(
    Schema.Struct({
      key: Schema.String,
      jobId: Schema.optionalKey(Schema.NullOr(Schema.String)),
      attempt: Schema.optionalKey(Schema.NullOr(Schema.Number)),
    }),
  ),
})

const LogStepsSchema = Schema.Array(Schema.Struct({ lines: Schema.Number }))

/** The Source CI jobs of the head, by job id. */
async function readCiJobs(session: SourceSession, target: ChangeRequestTarget, head: string) {
  const runs = await readPages(
    session,
    {
      path: `${repoPath(target.repository)}/ci/runs`,
      query: { pull: target.number, limit: RUNS_PAGE },
      schema: CiRunsSchema,
    },
    { cursor: null, maxPages: MAX_RUN_PAGES, itemsOf: (page) => page.items },
  )
  if (!runs.ok) return runs
  const atHead = runs.value.items.filter((run) => run.headSha === head).slice(0, MAX_RUNS)
  const details = await Promise.all(
    atHead.map((run) =>
      session.json({
        path: `${repoPath(target.repository)}/ci/runs/${encodeURIComponent(run.id)}`,
        schema: CiRunSchema,
      }),
    ),
  )
  const jobs = new Map<string, SourceCiJob>()
  for (const [index, detail] of details.entries()) {
    const run = atHead[index]
    if (!detail.ok) return detail
    if (run === undefined) continue
    for (const job of detail.value.jobs) {
      const jobId = job.jobId ?? ''
      if (jobId === '' || jobs.has(jobId)) continue
      jobs.set(jobId, {
        runId: run.id,
        workflow: run.workflow,
        key: job.key,
        attempt: job.attempt ?? null,
      })
    }
  }
  return ok<ReadonlyMap<string, SourceCiJob>>(jobs)
}

interface HeadChecks {
  readonly headCommit: string | null
  readonly checks: readonly ChangeRequestCheck[]
  readonly jobs: ReadonlyMap<string, SourceCiJob>
}

async function readHeadChecks(session: SourceSession, target: ChangeRequestTarget) {
  const pull = await readPull(session, target)
  if (!pull.ok) return pull
  const head = pull.value.headSha
  if (head === null) return ok<HeadChecks>({ headCommit: null, checks: [], jobs: new Map() })
  const [runs, merge, jobs] = await Promise.all([
    session.json({
      path: `${repoPath(target.repository)}/check-runs`,
      query: { sha: head },
      schema: CheckRunsSchema,
    }),
    session.json({ path: `${pullPath(target)}/checks`, schema: MergeChecksSchema }),
    readCiJobs(session, target, head),
  ])
  if (!runs.ok) return runs
  // Without its run a job still shows; it only names no log and no re-run.
  if (!jobs.ok && ACCOUNT_FAILURES.has(jobs.code)) return jobs
  const required = new Set((merge.ok ? merge.value.checks : []).map((check) => check.name))
  const known = jobs.ok ? jobs.value : new Map<string, SourceCiJob>()
  return ok<HeadChecks>({
    headCommit: head,
    checks: toChecks(runs.value, required, known),
    jobs: known,
  })
}

export async function readChecks(session: SourceSession, target: ChangeRequestTarget) {
  const read = await readHeadChecks(session, target)
  if (!read.ok) return read
  const value: ChangeRequestChecks = {
    headCommit: read.value.headCommit,
    state: changeRequestChecksState(read.value.checks),
    checks: read.value.checks,
    truncated: false,
  }
  return ok(value)
}

/** The selected checks with their jobs, in the order asked, or a failure naming a missing id. */
function selectChecks(read: HeadChecks, checkIds: readonly string[]) {
  const byId = new Map(read.checks.map((check) => [check.id, check]))
  const selected: { readonly check: ChangeRequestCheck; readonly job: SourceCiJob | null }[] = []
  for (const id of checkIds) {
    const check = byId.get(id)
    if (check === undefined) {
      return driverFailure(
        'not-found',
        `The head commit has no check ${id}. Read the checks again.`,
      )
    }
    const jobId = jobIdOf(id)
    selected.push({ check, job: jobId === null ? null : (read.jobs.get(jobId) ?? null) })
  }
  return ok(selected)
}

/** Why a check has no log or re-run; it points at the check's page only when there is one. */
function noJob(check: ChangeRequestCheck) {
  if (jobIdOf(check.id) !== null) {
    return 'TanStack Source did not list the run of this job, so OpenWaggle cannot address it.'
  }
  const elsewhere =
    'This check did not run on TanStack Source CI, which keeps no log or re-run of it.'
  return check.url === null ? elsewhere : `${elsewhere} Open its page.`
}

function jobPath(target: ChangeRequestTarget, job: SourceCiJob) {
  return `${repoPath(target.repository)}/ci/runs/${encodeURIComponent(job.runId)}`
}

/** The log's line count, from the `X-Log-Steps` header of any log read. */
function totalLines(headers: Headers) {
  const parsed = parseJsonBody(headers.get('x-log-steps') ?? '')
  const steps = parsed.ok ? decodeUnknownResult(LogStepsSchema, parsed.value) : null
  if (steps === null || !Result.isSuccess(steps)) return null
  return steps.success.reduce((sum, step) => sum + step.lines, 0)
}

async function readLog(
  session: SourceSession,
  target: ChangeRequestTarget,
  entry: { readonly check: ChangeRequestCheck; readonly job: SourceCiJob | null },
  lines: number,
) {
  const base = { checkId: entry.check.id, name: entry.check.name, url: entry.check.url }
  const none = (detail: string) =>
    ok<ChangeRequestCheckLog>({ ...base, log: null, truncated: false, detail })
  if (entry.job === null) return none(noJob(entry.check))
  const path = `${jobPath(target, entry.job)}/jobs/${encodeURIComponent(entry.job.key)}/logs`
  const read = (from: number, to: number) =>
    session.text({
      path,
      query: { from, to },
      accept: 'text/plain',
      maxBytes: LOG_TAIL_BYTES,
      tail: true,
    })
  // The first line's answer names every step's line count, so the tail is one more read.
  const first = await read(1, 1)
  const total = first.ok ? totalLines(first.value.headers) : null
  const from = total === null ? 1 : Math.max(1, total - Math.max(1, lines) + 1)
  const tail = first.ok && total !== null && total > 1 ? await read(from, total) : first
  if (!tail.ok && ACCOUNT_FAILURES.has(tail.code)) return tail
  if (!tail.ok) {
    return none(
      tail.code === 'not-found'
        ? 'TanStack Source keeps no log for this job: it has not started, or its log expired.'
        : tail.message,
    )
  }
  const log = tail.value.text.replace(ANSI, '').replace(/\n$/u, '')
  return ok<ChangeRequestCheckLog>({
    ...base,
    log,
    truncated: from > 1 || tail.value.truncated,
    detail: null,
  })
}

/** The head's checks again, and those of `checkIds` with their jobs. */
async function readSelected(
  session: SourceSession,
  target: ChangeRequestTarget,
  checkIds: readonly string[],
) {
  const read = await readHeadChecks(session, target)
  return read.ok ? selectChecks(read.value, checkIds) : read
}

/** The tail of each selected check's log; a check without one says why in its `detail`. */
export async function readCheckLogs(
  session: SourceSession,
  target: ChangeRequestTarget,
  input: ChangeRequestCheckLogInput,
) {
  if (input.checkIds.length > MAX_LOGS) {
    return driverFailure('invalid-target', `Ask for at most ${MAX_LOGS} check logs at once.`)
  }
  const selected = await readSelected(session, target, input.checkIds)
  if (!selected.ok) return selected
  const logs: ChangeRequestCheckLog[] = []
  // One at a time: logs are large, and Source counts each read.
  for (const entry of selected.value) {
    const log = await readLog(session, target, entry, input.tailLines)
    if (!log.ok) return log
    logs.push(log.value)
  }
  return ok<readonly ChangeRequestCheckLog[]>(logs)
}

/**
 * Re-runs each selected Source CI job, once: a write is never sent twice. A check that cannot be
 * re-run here, or one Source refused, says why; a signed-out or rate-limited account fails the call.
 */
export async function rerunChecks(
  session: SourceSession,
  target: ChangeRequestTarget,
  input: ChangeRequestCheckSelection,
) {
  const selected = await readSelected(session, target, input.checkIds)
  if (!selected.ok) return selected
  const reruns: ChangeRequestCheckRerun[] = []
  for (const { check, job } of selected.value) {
    if (job === null) {
      reruns.push({ checkId: check.id, rerun: false, detail: noJob(check) })
      continue
    }
    const sent = await session.json({
      method: 'POST',
      path: `${jobPath(target, job)}/jobs/rerun`,
      body: { job: job.key, ...(job.attempt === null ? {} : { attempt: job.attempt }) },
      schema: Schema.Unknown,
    })
    if (!sent.ok && ACCOUNT_FAILURES.has(sent.code)) return sent
    reruns.push({ checkId: check.id, rerun: sent.ok, detail: sent.ok ? null : sent.message })
  }
  return ok<readonly ChangeRequestCheckRerun[]>(reruns)
}
