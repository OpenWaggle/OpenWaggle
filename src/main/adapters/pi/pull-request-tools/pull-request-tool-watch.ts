import type {
  ChangeRequestWatchRefusal,
  SessionChangeRequestWatch,
} from '@shared/types/linked-change-request'
import type { ChangeRequestFailure } from '@shared/types/change-request-driver'
import type { PullRequestToolEnv, ResolvedPullRequest } from './pull-request-tool-context'
import { answered, failed } from './pull-request-tool-result'
import { resolvePullRequest } from './pull-request-tool-target'
import type { PullRequestWatchParameters } from './pull-request-tools-parameters'

/*
 * `pull_request_watch` starts, stops and lists this Session's Change request watches (issue #702,
 * story 50; glossary: Change request watch). The Session Host does the watching: the tool only
 * names the request. A watch writes nothing to the host, so starting one asks nobody; the Run its
 * wake starts keeps the Session's access mode (change-request-watch-delivery.ts).
 */

const NO_WATCHES = 'Change request watches are not running in this process, so nothing was started.'

/** What the agent does after a start: nothing, until the wake. */
const AFTER_START =
  'OpenWaggle now watches it. Finish your turn: do not poll, sleep or wait. A message starts a Run here when something needs this Session.'

const REFUSAL_CODES: Readonly<Record<ChangeRequestWatchRefusal, ChangeRequestFailure['code']>> = {
  'invalid-url': 'invalid-target',
  'session-not-found': 'not-found',
  'limit-reached': 'rejected',
  'not-watchable': 'unsupported',
  finished: 'rejected',
}

function watchRow(watch: SessionChangeRequestWatch) {
  const { identity } = watch
  return {
    url: identity.url,
    ...(identity.number === null ? {} : { number: identity.number }),
    until: watch.watch.until,
    startedBy: watch.watch.startedBy,
    startedAt: new Date(watch.watch.startedAt).toISOString(),
    checksRunning: watch.watch.checksRunning,
  }
}

async function start(
  env: PullRequestToolEnv,
  request: ResolvedPullRequest,
  until: NonNullable<PullRequestWatchParameters['until']>,
) {
  const watches = env.call.backend.watches()
  if (watches === null) return failed('unsupported', NO_WATCHES)
  // The read proves the request exists and gives the address the link is keyed by.
  const detail = await env.service((service) => service.detail(request.target))
  if (!detail.ok) return detail
  const { state } = detail.value
  if (state === 'merged' || state === 'closed') {
    // The Host knows a new link's state only after its first read; the tool has just read it.
    return failed('rejected', `${request.label} is already ${state}, so there is nothing to watch.`)
  }
  const result = await watches.start(env.call.sessionId, detail.value.url, until)
  if (result.status === 'refused') return failed(REFUSAL_CODES[result.reason], result.message)
  return answered({
    request: request.label,
    provider: request.target.repository.provider,
    watching: true,
    until: result.watch.until,
    status: result.status,
    next: AFTER_START,
  })
}

async function stop(env: PullRequestToolEnv, request: ResolvedPullRequest) {
  const watches = env.call.backend.watches()
  if (watches === null) return failed('unsupported', NO_WATCHES)
  const detail = await env.service((service) => service.detail(request.target))
  if (!detail.ok) return detail
  const result = await watches.stop(env.call.sessionId, detail.value.url)
  return answered({
    request: request.label,
    provider: request.target.repository.provider,
    watching: false,
    status: result.status,
  })
}

export async function watchPullRequest(
  env: PullRequestToolEnv,
  params: PullRequestWatchParameters,
) {
  const action = params.action ?? 'start'
  if (action === 'list') {
    const watches = env.call.backend.watches()
    return answered({
      watches: watches === null ? [] : (await watches.list(env.call.sessionId)).map(watchRow),
    })
  }
  const request = await resolvePullRequest(env, params)
  if (!request.ok) return request
  return action === 'stop'
    ? stop(env, request.value)
    : start(env, request.value, params.until ?? 'closed')
}
