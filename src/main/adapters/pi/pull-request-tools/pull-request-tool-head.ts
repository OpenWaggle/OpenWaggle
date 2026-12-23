import type { ChangeRequestTarget } from '@shared/types/change-request-driver'
import type { PullRequestToolEnv } from './pull-request-tool-context'
import { failed } from './pull-request-tool-result'

/*
 * A pinned write (a merge, auto-merge, a review with line comments) names the head commit the
 * agent last read (issue #702, story 58). It is checked against a fresh read before the user is
 * asked, so a moved head is refused without a pointless approval; the driver pins the write to
 * the same commit, so a push between the check and the write is refused too.
 */

const SHORT_SHA = 7

export const READ_AGAIN = 'Read the request again with pull_request_read before you try again.'

/** A failure with the note that tells the agent to read again when the head moved. */
export function withReadAgain<T extends { readonly code: string; readonly message: string }>(
  failure: T,
) {
  return failure.code === 'head-moved'
    ? { ...failure, message: `${failure.message} ${READ_AGAIN}` }
    : failure
}

/** The full head commit `expected` names, or why the write is refused. */
export async function pinnedHead(
  env: PullRequestToolEnv,
  target: ChangeRequestTarget,
  expected: string,
) {
  const detail = await env.service((service) => service.detail(target, { fresh: true }))
  if (!detail.ok) return detail
  const current = detail.value.headCommit
  const wanted = expected.trim().toLowerCase()
  if (current?.toLowerCase().startsWith(wanted) === true) {
    return { ok: true as const, value: { headCommit: current, detail: detail.value } }
  }
  return failed(
    'head-moved',
    `The head of ${target.repository.owner}/${target.repository.repository}#${String(target.number)} is ${current?.slice(0, SHORT_SHA) ?? 'unknown'}, not ${expected.slice(0, SHORT_SHA)}: it moved since you read it, or the commit is wrong. Nothing was written. ${READ_AGAIN}`,
  )
}
