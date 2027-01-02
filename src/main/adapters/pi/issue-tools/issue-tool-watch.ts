import type { ChangeRequestFailure } from '@shared/types/change-request-driver'
import type { IssueWatchRefusal, LinkedIssue } from '@shared/types/linked-issue'
import { answered, failed } from '../pull-request-tools/pull-request-tool-result'
import { type IssueToolEnv, resolveIssueTarget } from './issue-tool-handlers'
import type { IssueWatchParameters } from './issue-tools-parameters'

/*
 * `issue_watch` starts, stops and lists this Session's watches of issues (issue #702; glossary:
 * Change request watch, extended to issues). The Session Host does the watching: the tool only
 * names the issue. A watch writes nothing to the host, so starting one asks nobody; the Run its
 * wake starts keeps the Session's access mode (change-request-watch-delivery.ts).
 */

const NO_WATCHES = 'Issue watches are not running in this process, so nothing was started.'

/** What the agent does after a start: nothing, until the wake. */
const AFTER_START =
  'OpenWaggle now watches it. Finish your turn: do not poll, sleep or wait. A message starts a Run here when the issue gets a comment, closes or reopens, or its labels or assignees change.'

const REFUSAL_CODES: Readonly<Record<IssueWatchRefusal, ChangeRequestFailure['code']>> = {
  'invalid-url': 'invalid-target',
  'session-not-found': 'not-found',
  'limit-reached': 'rejected',
  'not-watchable': 'unsupported',
}

function watchRow(link: LinkedIssue) {
  const { identity, watch } = link
  const repository =
    identity.owner !== null && identity.repository !== null
      ? `${identity.owner}/${identity.repository}`
      : null
  return {
    url: identity.url,
    ...(repository === null || identity.number === null
      ? {}
      : { issue: `${repository}#${identity.number}` }),
    ...(identity.number === null ? {} : { number: identity.number }),
    ...(link.snapshot?.state == null ? {} : { state: link.snapshot.state }),
    startedBy: watch?.startedBy,
    startedAt: watch === null ? undefined : new Date(watch.startedAt).toISOString(),
    lastReadAt: watch?.lastReadAt == null ? null : new Date(watch.lastReadAt).toISOString(),
  }
}

export async function watchIssue(env: IssueToolEnv, params: IssueWatchParameters) {
  const watches = env.call.backend.issueWatches()
  const action = params.action ?? 'start'
  if (action === 'list') {
    const listed = watches === null ? [] : await watches.list(env.call.sessionId)
    return answered({ watches: listed.map(watchRow) })
  }
  const resolved = await resolveIssueTarget(env, params)
  if (!resolved.ok) return resolved
  if (watches === null) return failed('unsupported', NO_WATCHES)
  // The read proves the issue exists and gives the address the link is keyed by.
  const detail = await env.service((service) => service.detail(resolved.target))
  if (!detail.ok) return detail
  const { url } = detail.value
  if (action === 'stop') {
    const result = await watches.stop(env.call.sessionId, url)
    return answered({ issue: resolved.label, watching: false, status: result.status })
  }
  const result = await watches.start(env.call.sessionId, url)
  if (result.status === 'refused') return failed(REFUSAL_CODES[result.reason], result.message)
  return answered({
    issue: resolved.label,
    tracker: resolved.target.tracker,
    watching: true,
    state: detail.value.state,
    status: result.status,
    next: AFTER_START,
  })
}
