import type { ChangeRequestFailure } from '@shared/types/change-request-driver'
import { cappedRetryAt } from '../github-api/github-api-rate-limit'
import { gitlabText } from './gitlab-api-text'

/*
 * `glab api` failures as contract failures. The sign-in is glab's own (ADR 0098): OpenWaggle
 * passes no token and reads none, so the remedy for a refused sign-in is always `glab auth login`
 * for that host. Every sentence is built here from the status and GitLab's own message, never
 * from what glab printed about its configuration.
 */

const HTTP_BAD_REQUEST = 400
const HTTP_UNAUTHORIZED = 401
const HTTP_FORBIDDEN = 403
const HTTP_NOT_FOUND = 404
const HTTP_METHOD_NOT_ALLOWED = 405
const HTTP_NOT_ACCEPTABLE = 406
const HTTP_CONFLICT = 409
const HTTP_UNPROCESSABLE = 422
const HTTP_TOO_MANY_REQUESTS = 429
const MILLISECONDS_PER_SECOND = 1000
/** GitLab's 404 for a project the caller may not see (lib/api/helpers.rb `not_found!('Project')`). */
const PROJECT_NOT_FOUND = '404 Project Not Found'
/** GitLab's 403 with its own reason (lib/api/helpers.rb `forbidden!(reason)`). */
const FORBIDDEN_REASON = /^403 Forbidden - \S/u
/** A `RateLimit-Reset` above this is an epoch time in seconds, not a delay. */
const EPOCH_SECONDS_FLOOR = 1_000_000_000

/** What a write's failure adds when GitLab may have applied it before the answer was lost. */
const OUTCOME_UNKNOWN =
  'The outcome is not known: GitLab may have applied the change. Read the merge request again before you retry.'

/** stderr lines glab prints when it has no usable sign-in for the host. */
const SIGNED_OUT = /glab auth login|not logged in|not authenticated|invalid_grant|no token/iu

export function gitlabFailure(
  code: ChangeRequestFailure['code'],
  message: string,
  extra: Pick<ChangeRequestFailure, 'attention' | 'retryAt'> = {},
) {
  const failure: ChangeRequestFailure = { ok: false, code, message, ...extra }
  return failure
}

/*
 * Failures the account glab is signed in as may explain: a bare 403, and a project GitLab does not
 * show (GraphQL's null project, REST's "404 Project Not Found", which GitLab answers for a private
 * project the caller may not see). Any other 404, such as a ref or a job already deleted, is about
 * the thing asked for, not the account, and is not marked. The driver names the account once such
 * a failure ends a call (`createAccountNamer` in gitlab-api-refusal.ts). A failure made from one is
 * a new object and is not marked.
 */
const accessFailures = new WeakSet<ChangeRequestFailure>()

/** Marks `failure` as one the signed-in account may explain. */
export function accessFailure(failure: ChangeRequestFailure) {
  accessFailures.add(failure)
  return failure
}

export function isAccessFailure(failure: ChangeRequestFailure) {
  return accessFailures.has(failure)
}

export function glabMissing(host: string) {
  return gitlabFailure(
    'cli-missing',
    'The GitLab CLI (glab) is not installed. OpenWaggle reads and writes merge requests through `glab api`.',
    { attention: { kind: 'cli-missing', provider: 'gitlab', host, cli: 'glab' } },
  )
}

export function glabSignedOut(host: string) {
  return gitlabFailure(
    'not-authenticated',
    `glab is not signed in to ${host}, or GitLab refused its sign-in. Run \`glab auth login --hostname ${host}\`.`,
    {
      attention: {
        kind: 'not-signed-in',
        provider: 'gitlab',
        host,
        cli: 'glab',
        environmentTokenIgnored: false,
        ignoredTokenVariables: [],
      },
    },
  )
}

export function isSignedOutText(stderr: string) {
  return SIGNED_OUT.test(stderr)
}

/**
 * When a rate-limited call may be tried again, from `Retry-After` or `RateLimit-Reset`, and an hour
 * from now at the latest, as the GitHub and TanStack Source drivers cap it: a host's day-long wait
 * would hold the page's retry that long.
 */
export function retryAtOf(headers: ReadonlyMap<string, string>, now: number) {
  const retryAfter = Number(headers.get('retry-after'))
  if (Number.isFinite(retryAfter) && retryAfter > 0) {
    return cappedRetryAt(now + retryAfter * MILLISECONDS_PER_SECOND, now)
  }
  const reset = Number(headers.get('ratelimit-reset'))
  if (!Number.isFinite(reset) || reset <= 0) return null
  const at =
    reset > EPOCH_SECONDS_FLOOR
      ? reset * MILLISECONDS_PER_SECOND
      : now + reset * MILLISECONDS_PER_SECOND
  return cappedRetryAt(at, now)
}

/** What the failed call was, for the sentence. */
export interface GitlabCallContext {
  readonly host: string
  /** The call changes something, so a lost answer leaves its outcome unknown. */
  readonly write: boolean
  readonly now: number
}

/** A 403 or a 404, marked when the signed-in account may explain it. */
function refusalOf(status: number, message: string | null, said: string) {
  if (status === HTTP_NOT_FOUND) {
    const failure = gitlabFailure('not-found', said)
    return message === PROJECT_NOT_FOUND ? accessFailure(failure) : failure
  }
  // `forbidden!(reason)` writes "403 Forbidden - <reason>", such as "Job is not retryable", a
  // refusal of the request's state; only a bare 403 (`authorize!`) is about the account.
  if (message !== null && FORBIDDEN_REASON.test(message)) return gitlabFailure('forbidden', said)
  return accessFailure(gitlabFailure('forbidden', `${said} The account may not do this.`))
}

/** An HTTP answer GitLab gave with a status of 400 or more. */
export function gitlabStatusFailure(
  status: number,
  message: string | null,
  headers: ReadonlyMap<string, string>,
  context: GitlabCallContext,
) {
  const said = message === null ? `GitLab at ${context.host} answered ${status}.` : message
  if (status === HTTP_UNAUTHORIZED) return glabSignedOut(context.host)
  if (status === HTTP_FORBIDDEN || status === HTTP_NOT_FOUND) {
    return refusalOf(status, message, said)
  }
  if (status === HTTP_TOO_MANY_REQUESTS) {
    const retryAt = retryAtOf(headers, context.now)
    return gitlabFailure(
      'rate-limited',
      `GitLab at ${context.host} limits how often it is called. ${said}`,
      retryAt === null ? {} : { retryAt },
    )
  }
  // GitLab answers these before it changes anything: a missing or invalid field, a state that
  // forbids the call, a stale pin, a failed validation.
  if (
    status === HTTP_BAD_REQUEST ||
    status === HTTP_METHOD_NOT_ALLOWED ||
    status === HTTP_NOT_ACCEPTABLE ||
    status === HTTP_CONFLICT ||
    status === HTTP_UNPROCESSABLE
  ) {
    return gitlabFailure('rejected', said)
  }
  return gitlabFailure('unknown', context.write ? `${said} ${OUTCOME_UNKNOWN}` : said)
}

/** glab was stopped at its time or output limit before GitLab's answer was whole. */
export function glabStopped(context: GitlabCallContext) {
  const said = `GitLab at ${context.host} did not send its whole answer within the 60 s OpenWaggle waits for glab.`
  return gitlabFailure('unknown', context.write ? `${said} ${OUTCOME_UNKNOWN}` : said)
}

/** A line of glab 1.135's banner: padded `ERROR` between padded blank lines. */
const BANNER_LINE = /^(?:ERROR)?$/u

/**
 * What glab said, as one sentence. glab 1.135 prints a padded `ERROR` banner, then the reason
 * wrapped over padded lines ("Get \"https://…\": dial tcp: lookup …: no such" / "host."); an
 * older glab prints `glab: <reason>`.
 */
function reasonOf(stderr: string) {
  const words = stderr
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => !BANNER_LINE.test(line))
    .join(' ')
    .replace(/^glab:\s*/u, '')
  return gitlabText(words)
}

/** glab ended without an HTTP answer: no sign-in, no network, or glab itself failed. */
export function glabRunFailure(stderr: string, context: GitlabCallContext) {
  if (isSignedOutText(stderr)) return glabSignedOut(context.host)
  const reason = reasonOf(stderr)
  const said =
    reason === ''
      ? `glab api could not reach GitLab at ${context.host}.`
      : `glab api could not reach GitLab at ${context.host}: ${reason}`
  return gitlabFailure('unknown', context.write ? `${said} ${OUTCOME_UNKNOWN}` : said)
}

/** An answer OpenWaggle could not read. */
export function unreadableAnswer(context: GitlabCallContext, what: string) {
  const said = `GitLab at ${context.host} answered ${what} in a shape OpenWaggle could not read.`
  return gitlabFailure('unknown', context.write ? `${said} ${OUTCOME_UNKNOWN}` : said)
}
