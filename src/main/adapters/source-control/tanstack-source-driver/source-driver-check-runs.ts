import type { ChangeRequestCheckStatus } from '@shared/types/change-request'
import type { ChangeRequestCheck } from '@shared/types/change-request-hosted'
import { httpsLink } from '../change-request-driver-support'
import type { SourceCheckRun } from './source-driver-schemas'

/*
 * Check runs as contract checks. `GET /check-runs?sha=` lists every run of the head's checks,
 * so a re-run arrives beside the run it replaced: the newest run of a name is the check, and a
 * run Source marks `superseded` is history. A Source CI job is named by its job id; a check
 * synced from GitHub has no job id, so it is named by its source and name, which stay the same
 * for one head. When the head's CI jobs were read, a Source job's name gets its workflow
 * (`ci/test`), as the base branch's required checks name it.
 */

const JOB_PREFIX = 'job:'
const NAMED_PREFIX = 'check:'
const SUPERSEDED = 'superseded'

const CONCLUSIONS: ReadonlyMap<string, ChangeRequestCheckStatus> = new Map([
  ['success', 'passed'],
  ['failure', 'failed'],
  ['timed_out', 'failed'],
  ['action_required', 'failed'],
  ['startup_failure', 'failed'],
  ['error', 'failed'],
  ['cancelled', 'cancelled'],
  ['skipped', 'skipped'],
  ['neutral', 'skipped'],
  ['stale', 'skipped'],
])

const RUNNING = new Set(['queued', 'in_progress', 'waiting', 'pending', 'requested', 'running'])

/** A Source CI job of the head, as its run names it: what logs and re-runs are addressed by. */
export interface SourceCiJob {
  readonly runId: string
  readonly workflow: string
  /** The job's key in its run, such as `test (shard: 1)`. */
  readonly key: string
  readonly attempt: number | null
}

export function checkStatusOf(run: Pick<SourceCheckRun, 'status' | 'conclusion'>) {
  const status: ChangeRequestCheckStatus = RUNNING.has(run.status)
    ? 'pending'
    : run.conclusion === null
      ? 'unknown'
      : (CONCLUSIONS.get(run.conclusion) ?? 'unknown')
  return status
}

/** The Source CI job id of a check id, or null for a check that did not run on Source CI. */
export function jobIdOf(checkId: string) {
  return checkId.startsWith(JOB_PREFIX) ? checkId.slice(JOB_PREFIX.length) : null
}

function checkIdOf(run: SourceCheckRun) {
  const jobId = run.jobId ?? ''
  if (jobId !== '') return `${JOB_PREFIX}${jobId}`
  return `${NAMED_PREFIX}${run.source ?? 'source'}:${run.name}`
}

function isoOf(time: number | null | undefined) {
  return time === null || time === undefined ? undefined : new Date(time).toISOString()
}

function nameOf(run: SourceCheckRun, jobs: ReadonlyMap<string, SourceCiJob>) {
  const job = jobs.get(run.jobId ?? '')
  return job === undefined ? run.name : `${job.workflow}/${run.name}`
}

/** Whether `name` is one of the base branch's required checks, which name GitHub's `github:`. */
function isRequired(run: SourceCheckRun, name: string, required: ReadonlySet<string>) {
  const source = run.source ?? null
  return required.has(name) || (source !== null && required.has(`${source}:${name}`))
}

function toCheck(
  run: SourceCheckRun,
  name: string,
  required: ReadonlySet<string>,
  jobs: ReadonlyMap<string, SourceCiJob>,
) {
  // A log and a re-run are addressed by the job's run, which only a Source CI job listed with the
  // head's runs has: a check synced from GitHub, or a job whose run was not listed, has neither.
  const addressable = jobs.has(run.jobId ?? '')
  const startedAt = isoOf(run.startedAt)
  const completedAt = isoOf(run.completedAt)
  const summary = run.summary ?? ''
  const check: ChangeRequestCheck = {
    id: checkIdOf(run),
    name,
    status: checkStatusOf(run),
    url: httpsLink(run.url),
    required: isRequired(run, name, required),
    ...(summary === '' ? {} : { description: summary }),
    ...(startedAt === undefined ? {} : { startedAt }),
    ...(completedAt === undefined ? {} : { completedAt }),
    hasLog: addressable,
    rerunnable: addressable,
  }
  return check
}

/** The head's checks: the newest run of each name, in the order Source listed them first. */
export function toChecks(
  runs: readonly SourceCheckRun[],
  required: ReadonlySet<string>,
  jobs: ReadonlyMap<string, SourceCiJob> = new Map(),
) {
  const newest = new Map<string, { readonly run: SourceCheckRun; readonly at: number }>()
  for (const run of runs) {
    if (run.view === SUPERSEDED) continue
    const name = nameOf(run, jobs)
    const at = run.startedAt ?? run.completedAt ?? 0
    const held = newest.get(name)
    if (held === undefined || at > held.at) newest.set(name, { run, at })
  }
  return [...newest.entries()].map(([name, { run }]) => toCheck(run, name, required, jobs))
}
