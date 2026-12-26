import { Schema } from '@shared/schema'
import type { ChangeRequestFailure, ChangeRequestTarget } from '@shared/types/change-request-driver'
import type {
  ChangeRequestCheckLog,
  ChangeRequestCheckRerun,
} from '@shared/types/change-request-hosted'
import type {
  ChangeRequestCheckLogInput,
  ChangeRequestCheckSelection,
} from '../../../ports/change-request-driver'
import { type GitlabApi, projectSegment } from './gitlab-api-client'
import { ok } from './gitlab-driver-context'
import { parseCheckId } from './gitlab-driver-checks'

/*
 * Logs and re-runs of the checks a checks read listed. A job's log is its trace (two calls: the
 * job, for its name and address, then the trace); a job re-runs as a new job (one call); the
 * pipeline row re-runs every failed job of the pipeline (one call). An external status has no log
 * GitLab keeps and cannot be re-run from GitLab. Jobs are read in the request's own project, so an
 * id cannot reach another project's jobs.
 */

/** The escape character that starts an ANSI colour code. */
const ESCAPE_CODE = 0x1b
const ESCAPE = String.fromCharCode(ESCAPE_CODE)
/** ANSI colour codes and GitLab's collapsible-section markers in a raw trace. */
const TRACE_NOISE = new RegExp(
  `${ESCAPE}\\[[0-9;]*[A-Za-z]|section_(?:start|end):\\d+:[^\\s${ESCAPE}]*`,
  'gu',
)

const JobSchema = Schema.Struct({
  id: Schema.Number,
  name: Schema.String,
  web_url: Schema.NullOr(Schema.String),
})
const IgnoredBody = Schema.Unknown

/** Failures that stop the whole call rather than one check. */
function stopsEverything(failure: ChangeRequestFailure) {
  return (
    failure.code === 'cli-missing' ||
    failure.code === 'not-authenticated' ||
    failure.code === 'rate-limited'
  )
}

/**
 * The last `lines` lines a terminal would show: a carriage return starts its line again, and the
 * blank lines a section marker leaves at the end are dropped.
 */
function tail(text: string, lines: number) {
  const all = text
    .replace(TRACE_NOISE, '')
    .split('\n')
    .map((line) => line.slice(line.lastIndexOf('\r') + 1))
  while (all.length > 0 && all.at(-1) === '') all.pop()
  const kept = all.slice(Math.max(0, all.length - Math.max(0, lines)))
  return { log: kept.join('\n'), truncated: kept.length < all.length }
}

function noLog(checkId: string, detail: string) {
  const entry: ChangeRequestCheckLog = {
    checkId,
    name: checkId,
    url: null,
    log: null,
    truncated: false,
    detail,
  }
  return entry
}

async function jobLog(
  api: GitlabApi,
  target: ChangeRequestTarget,
  checkId: string,
  job: number,
  lines: number,
) {
  const path = `${projectSegment(target.repository)}/jobs/${job}`
  const read = await api.rest({ path }, JobSchema)
  if (!read.ok) return stopsEverything(read) ? read : ok(noLog(checkId, read.message))
  const trace = await api.restText({ path: `${path}/trace` })
  if (!trace.ok) return stopsEverything(trace) ? trace : ok(noLog(checkId, trace.message))
  const { log, truncated } = tail(trace.value, lines)
  const entry: ChangeRequestCheckLog = {
    checkId,
    name: read.value.name,
    url: read.value.web_url,
    log: log === '' ? null : log,
    truncated,
    detail: log === '' ? 'The job has written no log yet.' : null,
  }
  return ok(entry)
}

async function oneLog(api: GitlabApi, target: ChangeRequestTarget, checkId: string, lines: number) {
  const parsed = parseCheckId(checkId)
  if (parsed === null) return ok(noLog(checkId, 'This is not a check of this merge request.'))
  if (parsed.kind === 'status') {
    return ok(noLog(checkId, 'GitLab keeps no log for a status another system set.'))
  }
  if (parsed.kind === 'pipeline') {
    return ok(noLog(checkId, "A pipeline has no log of its own; read its jobs' logs."))
  }
  return jobLog(api, target, checkId, parsed.number, lines)
}

export async function readCheckLogs(
  api: GitlabApi,
  target: ChangeRequestTarget,
  input: ChangeRequestCheckLogInput,
) {
  const logs: ChangeRequestCheckLog[] = []
  for (const checkId of input.checkIds) {
    const log = await oneLog(api, target, checkId, input.tailLines)
    if (!log.ok) return log
    logs.push(log.value)
  }
  return ok(logs)
}

function rerunOf(checkId: string, detail: string | null) {
  const entry: ChangeRequestCheckRerun = { checkId, rerun: detail === null, detail }
  return entry
}

async function oneRerun(api: GitlabApi, target: ChangeRequestTarget, checkId: string) {
  const parsed = parseCheckId(checkId)
  if (parsed === null) return ok(rerunOf(checkId, 'This is not a check of this merge request.'))
  if (parsed.kind === 'status') {
    return ok(
      rerunOf(checkId, 'GitLab cannot re-run a status another system set. Re-run it there.'),
    )
  }
  const what = parsed.kind === 'job' ? 'jobs' : 'pipelines'
  const ran = await api.rest(
    { method: 'POST', path: `${projectSegment(target.repository)}/${what}/${parsed.number}/retry` },
    IgnoredBody,
  )
  if (ran.ok) return ok(rerunOf(checkId, null))
  return stopsEverything(ran) ? ran : ok(rerunOf(checkId, ran.message))
}

/** Each check is asked once; a failed re-run is never tried again. */
export async function rerunChecks(
  api: GitlabApi,
  target: ChangeRequestTarget,
  input: ChangeRequestCheckSelection,
) {
  const reruns: ChangeRequestCheckRerun[] = []
  for (const checkId of input.checkIds) {
    const rerun = await oneRerun(api, target, checkId)
    if (!rerun.ok) return rerun
    reruns.push(rerun.value)
  }
  return ok(reruns)
}
