import type { ChangeRequestCheckStatus } from '@shared/types/change-request'
import type { ChangeRequestCheck } from '@shared/types/change-request-hosted'
import type { SourceCheckRun } from './source-driver-schemas'

/*
 * Check runs as contract checks. A Source CI job is named by its job id; a check synced from
 * GitHub has no job id, so it is named by its source and name, which stay the same for one head.
 */

const JOB_PREFIX = 'job:'
const NAMED_PREFIX = 'check:'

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

export function checkStatusOf(run: Pick<SourceCheckRun, 'status' | 'conclusion'>) {
  const status: ChangeRequestCheckStatus = RUNNING.has(run.status)
    ? 'pending'
    : run.conclusion === null
      ? 'unknown'
      : (CONCLUSIONS.get(run.conclusion) ?? 'unknown')
  return status
}

function checkIdOf(run: SourceCheckRun) {
  const jobId = run.jobId ?? ''
  if (jobId !== '') return `${JOB_PREFIX}${jobId}`
  return `${NAMED_PREFIX}${run.source ?? 'source'}:${run.name}`
}

function isoOf(time: number | null | undefined) {
  return time === null || time === undefined ? undefined : new Date(time).toISOString()
}

/** Whether `run` is one of the base branch's required checks, which name GitHub's with `github:`. */
function isRequired(run: SourceCheckRun, required: ReadonlySet<string>) {
  const source = run.source ?? null
  return required.has(run.name) || (source !== null && required.has(`${source}:${run.name}`))
}

/**
 * The head's checks: superseded runs left out, and of two runs with one id the later one kept,
 * so a re-run replaces the run it repeats.
 */
export function toChecks(runs: readonly SourceCheckRun[], required: ReadonlySet<string>) {
  const byId = new Map<string, ChangeRequestCheck>()
  for (const run of runs) {
    if (run.superseded === true) continue
    const startedAt = isoOf(run.startedAt)
    const completedAt = isoOf(run.completedAt)
    const summary = run.summary ?? ''
    const check: ChangeRequestCheck = {
      id: checkIdOf(run),
      name: run.name,
      status: checkStatusOf(run),
      url: run.url ?? null,
      required: isRequired(run, required),
      ...(summary === '' ? {} : { description: summary }),
      ...(startedAt === undefined ? {} : { startedAt }),
      ...(completedAt === undefined ? {} : { completedAt }),
    }
    byId.set(check.id, check)
  }
  return [...byId.values()]
}
