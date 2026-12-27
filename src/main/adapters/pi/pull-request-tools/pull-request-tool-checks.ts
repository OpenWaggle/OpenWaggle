import type { ChangeRequestTarget } from '@shared/types/change-request-driver'
import { redactSourceControlText } from '../source-control-tool-redaction'
import {
  approvalLabel,
  authorizePullRequestWrite,
  requestWrite,
} from './pull-request-tool-authorize'
import { unsupportedWrite } from './pull-request-tool-capabilities'
import type { PullRequestToolEnv } from './pull-request-tool-context'
import {
  answered,
  clippedTail,
  failed,
  PULL_REQUEST_SECTIONS_BYTES,
} from './pull-request-tool-result'
import { checksSection } from './pull-request-tool-sections'
import { resolvePullRequest } from './pull-request-tool-target'
import type { PullRequestChecksParameters } from './pull-request-tools-parameters'

/*
 * `pull_request_checks`: a request's checks, the tail of failed logs, and re-running failed
 * checks. Listing and logs are reads; a re-run asks first.
 */

const DEFAULT_TAIL_LINES = 80
/** Logs read in one call when the agent names none: the failed checks, at most this many. */
const MAX_DEFAULT_CHECKS = 5
/** Room each log's name, url and notes take beside the log itself. */
const LOG_ENTRY_BYTES = 512

/** The ids the agent named, or the failed checks' ids. */
async function checkIds(
  env: PullRequestToolEnv,
  target: ChangeRequestTarget,
  named?: readonly string[],
) {
  if (named !== undefined && named.length > 0) {
    return { ok: true as const, value: named }
  }
  const checks = await env.service((service) => service.checks(target))
  if (!checks.ok) return checks
  const ids = checks.value.checks
    .filter((check) => check.status === 'failed' || check.status === 'cancelled')
    .slice(0, MAX_DEFAULT_CHECKS)
    .map((check) => check.id)
  if (ids.length === 0) return failed('not-found', 'No check failed. Name checkIds from list.')
  return { ok: true as const, value: ids }
}

async function logs(
  env: PullRequestToolEnv,
  target: ChangeRequestTarget,
  label: string,
  params: PullRequestChecksParameters,
) {
  const ids = await checkIds(env, target, params.checkIds)
  if (!ids.ok) return ids
  const read = await env.service((service) =>
    service.checkLogs(target, {
      checkIds: ids.value,
      tailLines: params.tailLines ?? DEFAULT_TAIL_LINES,
    }),
  )
  if (!read.ok) return read
  const share =
    Math.floor(PULL_REQUEST_SECTIONS_BYTES / Math.max(1, read.value.length)) - LOG_ENTRY_BYTES
  return answered({
    request: label,
    provider: target.repository.provider,
    logs: read.value.map((log) => ({
      checkId: log.checkId,
      name: log.name,
      url: log.url,
      // A CI log can print a token; none reaches the model.
      log: log.log === null ? null : clippedTail(redactSourceControlText(log.log), share),
      ...(log.truncated ? { earlierLinesOnHost: true } : {}),
      ...(log.detail === null ? {} : { detail: log.detail }),
    })),
  })
}

async function rerun(
  env: PullRequestToolEnv,
  target: ChangeRequestTarget,
  label: string,
  params: PullRequestChecksParameters,
) {
  const missing = await unsupportedWrite(
    env,
    target.repository,
    (capabilities) => capabilities.rerunChecks,
    're-run checks',
  )
  if (missing) return missing
  const ids = await checkIds(env, target, params.checkIds)
  if (!ids.ok) return ids
  const refused = await authorizePullRequestWrite(
    env.call,
    requestWrite(
      { target, label },
      'rerun-checks',
      `re-run ${String(ids.value.length)} checks of ${approvalLabel({ target })}`,
    ),
  )
  if (refused) return refused
  const reruns = await env.service((service) =>
    service.rerunChecks(target, { checkIds: ids.value }),
  )
  if (!reruns.ok) return reruns
  return answered({ request: label, provider: target.repository.provider, reruns: reruns.value })
}

export async function pullRequestChecks(
  env: PullRequestToolEnv,
  params: PullRequestChecksParameters,
) {
  const request = await resolvePullRequest(env, params)
  if (!request.ok) return request
  const { target, label } = request.value
  if (params.action === 'logs') return logs(env, target, label, params)
  if (params.action === 'rerun') return rerun(env, target, label, params)
  const checks = await env.service((service) => service.checks(target))
  if (!checks.ok) return checks
  return answered({
    request: label,
    provider: target.repository.provider,
    ...checksSection(checks.value, PULL_REQUEST_SECTIONS_BYTES),
  })
}
