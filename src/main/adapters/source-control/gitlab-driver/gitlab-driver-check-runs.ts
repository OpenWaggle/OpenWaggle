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
import { httpsLink } from '../change-request-driver-support'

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

/**
 * The most of a trace read. GitLab sends a trace whole (up to 100 MB by default) and takes no byte
 * range before its master branch, so a longer log is read from its start and cut here.
 */
const TRACE_BYTES = 16 * 1024 * 1024
const TRACE_CUT =
  'OpenWaggle read only the start of this log: it is longer than 16 MiB, or GitLab did not send all of it within 60 s. These are not its last lines; the whole log is on GitLab.'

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
  const trace = await api.restText({ path: `${path}/trace` }, TRACE_BYTES)
  if (!trace.ok) return stopsEverything(trace) ? trace : ok(noLog(checkId, trace.message))
  const { cut } = trace.value
  // A cut trace ends inside a line: the part after its last line break is dropped.
  const text = cut
    ? trace.value.text.slice(0, trace.value.text.lastIndexOf('\n') + 1)
    : trace.value.text
  const { log, truncated } = tail(text, lines)
  const entry: ChangeRequestCheckLog = {
    checkId,
    name: read.value.name,
    url: httpsLink(read.value.web_url),
    // The window heads a cut log "the last lines", so the log itself says it stops early.
    log: cut ? `${log}\n${TRACE_CUT}` : log === '' ? null : log,
    truncated: truncated || cut,
    detail: cut ? TRACE_CUT : log === '' ? 'The job has written no log yet.' : null,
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
  for (const [index, checkId] of input.checkIds.entries()) {
    const rerun = await oneRerun(api, target, checkId)
    if (!rerun.ok) {
      // Once a check re-ran, the answer keeps it: the checks left are not re-run, with the reason.
      if (!reruns.some((entry) => entry.rerun)) return rerun
      const left = input.checkIds.slice(index).map((id) => rerunOf(id, rerun.message))
      return ok([...reruns, ...left])
    }
    reruns.push(rerun.value)
  }
  return ok(reruns)
}
