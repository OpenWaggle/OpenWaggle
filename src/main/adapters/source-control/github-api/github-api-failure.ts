import { redactSensitiveText } from '@shared/utils/redact'
import { HTTP_STATUS, MS_PER_SECOND } from './github-api-status'

/** Why GitHub refused a request it understood. */
export type GithubForbiddenReason =
  /** An organization enforces SAML single sign-on and the token is not authorized for it. */
  | 'saml-sso'
  /** An organization refuses fine-grained tokens whose lifetime is longer than it allows. */
  | 'token-lifetime'
  /** The token lacks a scope or permission, or the account has no access. */
  | 'permission'

interface FailureBase {
  /** The Source control host key the request went to, such as `github.com`. */
  readonly host: string
  /** Readable text with no token, Authorization header or signed URL in it. */
  readonly message: string
}

/**
 * Every way a GitHub API call can fail. The client returns one of these and never throws.
 * `githubMessages` are GitHub's own error texts, redacted and capped.
 */
export type GithubApiFailure =
  | (FailureBase & { readonly kind: 'unauthenticated' })
  | (FailureBase & {
      readonly kind: 'forbidden'
      readonly reason: GithubForbiddenReason
      readonly githubMessages: readonly string[]
      /** The organization's sign-on page, without the signed query, for `saml-sso`. */
      readonly ssoUrl: string | null
    })
  | (FailureBase & { readonly kind: 'not-found'; readonly githubMessages: readonly string[] })
  | (FailureBase & {
      readonly kind: 'rate-limited'
      /** The quota that ran out (`core`, `graphql`, `search`), when GitHub named it. */
      readonly resource: string | null
      /** Epoch milliseconds when the quota resets, when known. */
      readonly retryAt: number | null
    })
  | (FailureBase & {
      readonly kind: 'secondary-rate-limit'
      /** How long to wait before the next request to this host with this token. */
      readonly retryAfterMs: number
      readonly retryAt: number
    })
  | (FailureBase & { readonly kind: 'network' })
  | (FailureBase & { readonly kind: 'timeout'; readonly timeoutMs: number })
  /** The caller's signal aborted the request. */
  | (FailureBase & { readonly kind: 'aborted' })
  | (FailureBase & { readonly kind: 'server'; readonly status: number })
  /** GitHub refused the request as invalid or conflicting (HTTP 409 or 422, GraphQL errors). */
  | (FailureBase & {
      readonly kind: 'rejected'
      readonly status: number
      readonly githubMessages: readonly string[]
    })
  | (FailureBase & { readonly kind: 'invalid-response'; readonly detail: string })

/** A call that failed; it fits every `GithubApiResult`. */
export interface GithubApiFailed {
  readonly ok: false
  readonly failure: GithubApiFailure
}

export type GithubApiResult<T> = { readonly ok: true; readonly value: T } | GithubApiFailed

export function githubApiSuccess<T>(value: T) {
  const result: GithubApiResult<T> = { ok: true, value }
  return result
}

export function githubApiFailed(failure: GithubApiFailure) {
  const result: GithubApiFailed = { ok: false, failure }
  return result
}

const MAX_GITHUB_MESSAGES = 5
const MAX_GITHUB_MESSAGE_LENGTH = 400
const MIN_LITERAL_TOKEN_LENGTH = 8
/** GitHub token prefixes: classic, OAuth, user-to-server, server-to-server, refresh, fine-grained. */
const GITHUB_TOKENS = /\b(?:gh[opsur]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/gu
/** The query of any URL: storage download links carry their signature there. */
const URL_QUERY = /\b(https?:\/\/[^\s?#"'<>]+)[?#][^\s"'<>]*/giu
const URL_USERINFO = /\b(https?:\/\/)[^/\s@]+@/giu

/**
 * Text from a response or an error with `token` and every other credential removed: the token
 * itself wherever it appears, GitHub token shapes, `Bearer` values, URL userinfo and every URL
 * query, since a signed storage URL is a credential.
 */
export function redactGithubApiText(text: string, token: string) {
  let redacted = text
  if (token.length >= MIN_LITERAL_TOKEN_LENGTH) {
    redacted = redacted.split(token).join('[REDACTED_TOKEN]')
  }
  redacted = redacted
    .replace(URL_USERINFO, '$1')
    .replace(URL_QUERY, '$1?[REDACTED]')
    .replace(GITHUB_TOKENS, '[REDACTED_TOKEN]')
  return redactSensitiveText(redacted)
}

/** At most five of GitHub's messages, each redacted and cut to 400 characters. */
export function boundedGithubMessages(messages: readonly string[], token: string) {
  return messages
    .filter((message) => message.trim().length > 0)
    .slice(0, MAX_GITHUB_MESSAGES)
    .map((message) =>
      redactGithubApiText(message.trim(), token).slice(0, MAX_GITHUB_MESSAGE_LENGTH),
    )
}

/** Widens a constructed failure to the union, so callers never depend on its parts. */
function failure(value: GithubApiFailure) {
  return value
}

/**
 * GitHub's own words as sentences: each loses a closing `.`, `;`, `:` or `,` and ends in a full
 * stop, except a question or an exclamation, which keeps its own mark and takes no second one.
 */
function said(messages: readonly string[]) {
  const sentences = messages
    .map((message) => message.replace(/[\s.;:,]+$/u, ''))
    .filter((message) => message.length > 0)
    .map((message) => (/[!?]$/u.test(message) ? message : `${message}.`))
  return sentences.length === 0 ? '' : ` GitHub said: ${sentences.join(' ')}`
}

function seconds(ms: number) {
  return Math.max(1, Math.ceil(ms / MS_PER_SECOND))
}

export function unauthenticatedFailure(host: string) {
  return failure({
    kind: 'unauthenticated',
    host,
    message: `GitHub at ${host} did not accept the token. It may have expired or been revoked; sign in again or replace the token.`,
  })
}

export function forbiddenFailure(input: {
  readonly host: string
  readonly reason: GithubForbiddenReason
  readonly githubMessages: readonly string[]
  readonly ssoUrl: string | null
}) {
  const { host, reason, githubMessages, ssoUrl } = input
  const message =
    reason === 'saml-sso'
      ? `An organization on ${host} enforces SAML single sign-on, and this token is not authorized for it. Authorize the token for the organization${ssoUrl === null ? '' : ` at ${ssoUrl}`}, then try again.`
      : reason === 'token-lifetime'
        ? `An organization on ${host} refuses fine-grained tokens with a lifetime longer than it allows. Create a token with a shorter expiry.${said(githubMessages)}`
        : `GitHub at ${host} refused the request: the token lacks a permission or the account has no access.${said(githubMessages)}`
  return failure({
    kind: 'forbidden',
    host,
    reason,
    githubMessages,
    ssoUrl,
    message,
  })
}

export function notFoundFailure(host: string, githubMessages: readonly string[]) {
  return failure({
    kind: 'not-found',
    host,
    githubMessages,
    message: `GitHub at ${host} could not find it, or the token cannot see it.${said(githubMessages)}`,
  })
}

export function rateLimitedFailure(input: {
  readonly host: string
  readonly resource: string | null
  readonly retryAt: number | null
}) {
  const { host, resource, retryAt } = input
  const quota = resource === null ? 'API rate limit' : `${resource} API rate limit`
  const until = retryAt === null ? '' : ` until ${new Date(retryAt).toISOString()}`
  return failure({
    kind: 'rate-limited',
    host,
    resource,
    retryAt,
    message: `GitHub's ${quota} for this token on ${host} is used up${until}.`,
  })
}

export function secondaryRateLimitFailure(host: string, retryAt: number, now: number) {
  const retryAfterMs = Math.max(0, retryAt - now)
  return failure({
    kind: 'secondary-rate-limit',
    host,
    retryAfterMs,
    retryAt,
    message: `GitHub at ${host} asked OpenWaggle to slow down (secondary rate limit). Try again in ${seconds(retryAfterMs)} s.`,
  })
}

/** `proxy`: the Host's proxy failure, which names the proxy (ADR 0107). */
export function networkFailure(host: string, code: string | null, proxy: string | null = null) {
  const reason = proxy === null ? (code === null ? '' : ` (${code})`) : `: ${proxy}`
  return failure({ kind: 'network', host, message: `Could not reach GitHub at ${host}${reason}.` })
}

export function timeoutFailure(host: string, timeoutMs: number) {
  return failure({
    kind: 'timeout',
    host,
    timeoutMs,
    message: `GitHub at ${host} did not answer within ${seconds(timeoutMs)} s.`,
  })
}

export function abortedFailure(host: string) {
  return failure({
    kind: 'aborted',
    host,
    message: `The request to GitHub at ${host} was cancelled.`,
  })
}

export function serverFailure(host: string, status: number) {
  return failure({
    kind: 'server',
    host,
    status,
    message: `GitHub at ${host} answered with a server error (HTTP ${status}). Try again later.`,
  })
}

export function rejectedFailure(host: string, status: number, githubMessages: readonly string[]) {
  return failure({
    kind: 'rejected',
    host,
    status,
    githubMessages,
    message: `GitHub at ${host} refused the request${status === HTTP_STATUS.OK ? '' : ` (HTTP ${status})`}.${said(githubMessages)}`,
  })
}

/** A request the client refused to send, such as one to a host that is not a host name. */
export function unsentFailure(host: string, reason: string) {
  return failure({
    kind: 'rejected',
    host,
    status: 0,
    githubMessages: [],
    message: `OpenWaggle did not send the request to ${host}: ${reason}`,
  })
}

export function invalidResponseFailure(host: string, detail: string) {
  return failure({
    kind: 'invalid-response',
    host,
    detail,
    message: `GitHub at ${host} sent an answer OpenWaggle could not read: ${detail}`,
  })
}
