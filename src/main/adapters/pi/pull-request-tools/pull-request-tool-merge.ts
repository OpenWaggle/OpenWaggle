import type { ChangeRequestMergeMethod } from '@shared/types/change-request'
import {
  approvalLabel,
  atHead,
  authorizePullRequestWrite,
  requestWrite,
} from './pull-request-tool-authorize'
import { unsupportedWrite } from './pull-request-tool-capabilities'
import type { PullRequestToolEnv, ResolvedPullRequest } from './pull-request-tool-context'
import { invalidHeadPin, pinnedHead, READ_AGAIN, withReadAgain } from './pull-request-tool-head'
import { answered, failed } from './pull-request-tool-result'
import { summaryRow } from './pull-request-tool-sections'
import { resolvePullRequest } from './pull-request-tool-target'
import type { PullRequestMergeParameters } from './pull-request-tools-parameters'

/*
 * `pull_request_merge` never merges on a guess (issue #702, story 58): a merge, and enabling
 * auto-merge, need the head commit the agent last read and are refused when the head moved.
 * Disabling auto-merge merges nothing and needs no commit.
 */

const SHORT_SHA = 7

type PinnedAction = 'merge' | 'enable-auto-merge'

async function disableAutoMerge(env: PullRequestToolEnv, request: ResolvedPullRequest) {
  const { target, label } = request
  const refused = await authorizePullRequestWrite(
    env.call,
    requestWrite(
      request,
      'disable-auto-merge',
      `turn off auto-merge for ${approvalLabel(request)}`,
    ),
  )
  if (refused) return refused
  const outcome = await env.service((service) =>
    service.runAction(target, { action: 'disable-auto-merge' }),
  )
  if (!outcome.ok) return outcome
  return answered({ request: label, provider: target.repository.provider, autoMerge: false })
}

/** A merge, or auto-merge turned on, pinned to the head commit the agent read. */
async function pinnedMerge(
  env: PullRequestToolEnv,
  request: ResolvedPullRequest,
  action: PinnedAction,
  expected: string,
  requested: ChangeRequestMergeMethod | undefined,
) {
  const { target, label } = request
  const pinned = await pinnedHead(env, target, expected)
  if (!pinned.ok) return pinned
  const { headCommit, detail } = pinned.value
  const method = requested ?? detail.merge.methods[0]
  if (method === undefined) {
    return failed('rejected', detail.merge.reason ?? `${label} allows no merge method now.`)
  }
  const at = `${approvalLabel(request)} (${method}) at ${headCommit.slice(0, SHORT_SHA)}`
  const refused = await authorizePullRequestWrite(
    env.call,
    atHead(
      requestWrite(
        request,
        action,
        action === 'merge' ? `merge ${at}` : `turn on auto-merge for ${at}`,
      ),
      headCommit,
    ),
  )
  if (refused) return refused
  const outcome = await env.service((service) =>
    service.runAction(target, { action, method, expectedHeadCommit: headCommit }),
  )
  if (!outcome.ok) return withReadAgain(outcome)
  return answered({
    request: label,
    provider: target.repository.provider,
    ...(action === 'merge' ? { merged: true } : { autoMerge: true }),
    method,
    headCommit,
    ...(outcome.value === null ? {} : { now: summaryRow(outcome.value, false) }),
  })
}

/** What each merge action does, for the refusal of a host that cannot. */
const MERGE_OPERATIONS = {
  merge: 'merge change requests',
  'enable-auto-merge': 'turn on auto-merge',
  'disable-auto-merge': 'turn off auto-merge',
} as const

export async function mergePullRequest(
  env: PullRequestToolEnv,
  params: PullRequestMergeParameters,
) {
  const action = params.action ?? 'merge'
  const expected = params.expectedHeadCommit
  if (action !== 'disable-auto-merge' && expected === undefined) {
    return failed(
      'invalid-target',
      `Not merged: ${action} needs expectedHeadCommit, the summary.headCommit you last read. ${READ_AGAIN} Merge only what the user asked you to merge.`,
    )
  }
  const invalid = expected === undefined ? null : invalidHeadPin(expected)
  if (invalid) return invalid
  const request = await resolvePullRequest(env, params)
  if (!request.ok) return request
  const { method } = params
  const missing = await unsupportedWrite(
    env,
    request.value.target.repository,
    (capabilities) =>
      capabilities.actions.includes(action) &&
      (method === undefined || capabilities.mergeMethods.includes(method)),
    method === undefined ? MERGE_OPERATIONS[action] : `merge with the ${method} method`,
  )
  if (missing) return missing
  if (action === 'disable-auto-merge' || expected === undefined) {
    return disableAutoMerge(env, request.value)
  }
  return pinnedMerge(env, request.value, action, expected, method)
}
