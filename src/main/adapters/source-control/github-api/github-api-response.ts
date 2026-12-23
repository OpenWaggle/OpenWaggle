import {
  boundedGithubMessages,
  forbiddenFailure,
  type GithubForbiddenReason,
  invalidResponseFailure,
  notFoundFailure,
  rateLimitedFailure,
  rejectedFailure,
  secondaryRateLimitFailure,
  serverFailure,
  unauthenticatedFailure,
} from './github-api-failure'
import type { GithubHttpAnswer } from './github-api-http'
import { retryAtFromRetryAfter } from './github-api-rate-limit'
import { HTTP_STATUS, isSuccessStatus, MS_PER_SECOND } from './github-api-status'

export interface GithubResponseContext {
  readonly host: string
  readonly token: string
  readonly now: number
  /** The quota the request was expected to spend, when the answer does not name one. */
  readonly resource: string
}

/** A GraphQL error as GitHub sends it: `type` is `NOT_FOUND`, `FORBIDDEN`, `RATE_LIMITED`, .... */
export interface GithubGraphqlError {
  readonly type: string | null
  readonly message: string
  readonly path: readonly (string | number)[]
}

/** GitHub asks for at least a minute's wait after a secondary limit that names no time. */
const SECONDARY_DEFAULT_WAIT_MS = 60_000
const SAML = /\bSAML\b/u
const TOKEN_LIFETIME = /fine-grained.*lifetime|lifetime.*fine-grained/isu
const NAMES_LIMIT = /rate limit|abuse detection mechanism/iu
const NAMES_SECONDARY = /secondary rate limit|abuse detection mechanism/iu
const PRIMARY_EXCEEDED = /rate limit (?:already )?exceeded/iu

function isObject(value: unknown): value is object {
  return typeof value === 'object' && value !== null
}

function stringField(value: unknown, field: string) {
  if (!isObject(value) || !(field in value)) return null
  const entry: unknown = Reflect.get(value, field)
  return typeof entry === 'string' ? entry : null
}

export function parseJsonBody(body: string) {
  try {
    const parsed: unknown = JSON.parse(body)
    return { ok: true, value: parsed } as const
  } catch {
    return { ok: false } as const
  }
}

/** GitHub's REST error texts: `message`, then each entry of `errors`. */
export function restErrorMessages(body: string) {
  const parsed = parseJsonBody(body)
  if (!parsed.ok) return []
  const errors: unknown = isObject(parsed.value) ? Reflect.get(parsed.value, 'errors') : null
  const details = (Array.isArray(errors) ? errors : []).flatMap((entry: unknown) => {
    if (typeof entry === 'string') return [entry]
    const message = stringField(entry, 'message')
    if (message !== null) return [message]
    const field = stringField(entry, 'field')
    const code = stringField(entry, 'code')
    return field !== null && code !== null ? [`${field} ${code}`] : []
  })
  const message = stringField(parsed.value, 'message')
  return [...(message === null ? [] : [message]), ...details]
}

/** The `errors` of a GraphQL answer, each with its type, message and path. */
export function graphqlErrors(value: unknown) {
  const errors: unknown = isObject(value) ? Reflect.get(value, 'errors') : null
  if (!Array.isArray(errors)) return []
  return errors.map((entry: unknown) => {
    const path: unknown = isObject(entry) ? Reflect.get(entry, 'path') : null
    const error: GithubGraphqlError = {
      type: stringField(entry, 'type'),
      message: stringField(entry, 'message') ?? '',
      path: Array.isArray(path)
        ? path.filter((part: unknown) => typeof part === 'string' || typeof part === 'number')
        : [],
    }
    return error
  })
}

/** A GraphQL error that withholds a node from this token: `FORBIDDEN`, or a SAML refusal. */
export function isForbiddenGraphqlError(error: GithubGraphqlError) {
  return error.type === 'FORBIDDEN' || SAML.test(error.message)
}

/** The organization sign-on page from `x-github-sso: required; url=...`, without its query. */
function ssoUrl(headers: Headers) {
  const match = /\burl=(https:\/\/[^\s;,]+)/u.exec(headers.get('x-github-sso') ?? '')
  const url = match?.[1]
  if (url === undefined || !URL.canParse(url)) return null
  const parsed = new URL(url)
  return `${parsed.origin}${parsed.pathname}`
}

export function forbiddenReason(headers: Headers, messages: readonly string[]) {
  const ssoRequired = (headers.get('x-github-sso') ?? '').startsWith('required')
  if (ssoRequired || messages.some((m) => SAML.test(m))) return 'saml-sso'
  if (messages.some((m) => TOKEN_LIFETIME.test(m))) return 'token-lifetime'
  return 'permission'
}

export function forbiddenFailureFrom(
  context: GithubResponseContext,
  headers: Headers,
  messages: readonly string[],
) {
  const reason: GithubForbiddenReason = forbiddenReason(headers, messages)
  return forbiddenFailure({
    host: context.host,
    reason,
    githubMessages: boundedGithubMessages(messages, context.token),
    ssoUrl: reason === 'saml-sso' ? ssoUrl(headers) : null,
  })
}

/** Whether an answer reports a rate limit, primary or secondary. */
function isRateLimited(
  answer: Pick<GithubHttpAnswer, 'status' | 'headers'>,
  messages: readonly string[],
  graphqlTypes: readonly (string | null)[],
) {
  const exhausted = answer.headers.get('x-ratelimit-remaining')?.trim() === '0'
  if (answer.status === HTTP_STATUS.TOO_MANY_REQUESTS) return true
  if (answer.status === HTTP_STATUS.FORBIDDEN) {
    return exhausted || messages.some((m) => NAMES_LIMIT.test(m))
  }
  if (answer.status !== HTTP_STATUS.OK) return false
  return (
    graphqlTypes.includes('RATE_LIMITED') ||
    messages.some((m) => PRIMARY_EXCEEDED.test(m) || NAMES_SECONDARY.test(m))
  )
}

/**
 * The rate-limit failure an answer reports, or null. HTTP 429 is always one; a 403 only when the
 * quota is at zero or GitHub's text names a limit, since a proxy can refuse with `retry-after`
 * alone; a GraphQL 200 when an error is `RATE_LIMITED` or says the limit was exceeded. It is a
 * secondary limit when GitHub says so, sends `retry-after`, or answers 429 with quota left.
 */
export function rateLimitFailure(
  context: GithubResponseContext,
  answer: Pick<GithubHttpAnswer, 'status' | 'headers'>,
  messages: readonly string[],
  graphqlTypes: readonly (string | null)[] = [],
) {
  if (!isRateLimited(answer, messages, graphqlTypes)) return null
  const { headers } = answer
  const exhausted = headers.get('x-ratelimit-remaining')?.trim() === '0'
  const retryAfter = retryAtFromRetryAfter(headers.get('retry-after'), context.now)
  const secondary =
    retryAfter !== null ||
    messages.some((m) => NAMES_SECONDARY.test(m)) ||
    (!exhausted && answer.status === HTTP_STATUS.TOO_MANY_REQUESTS)
  if (secondary) {
    const retryAt = Math.max(retryAfter ?? context.now + SECONDARY_DEFAULT_WAIT_MS, context.now)
    return secondaryRateLimitFailure(context.host, retryAt, context.now)
  }
  const reset = Number(headers.get('x-ratelimit-reset'))
  return rateLimitedFailure({
    host: context.host,
    resource: headers.get('x-ratelimit-resource')?.trim() || context.resource,
    retryAt: Number.isFinite(reset) && reset > 0 ? reset * MS_PER_SECOND : null,
  })
}

/** The failure a status other than 2xx and 304 means, once it is not a rate limit. */
function statusFailure(
  context: GithubResponseContext,
  answer: GithubHttpAnswer,
  messages: readonly string[],
) {
  const { host, token } = context
  const { status } = answer
  if (status === HTTP_STATUS.UNAUTHORIZED) return unauthenticatedFailure(host)
  if (status === HTTP_STATUS.FORBIDDEN) {
    return forbiddenFailureFrom(context, answer.headers, messages)
  }
  if (status === HTTP_STATUS.NOT_FOUND) {
    return notFoundFailure(host, boundedGithubMessages(messages, token))
  }
  if (status >= HTTP_STATUS.SERVER_ERROR) return serverFailure(host, status)
  if (status >= HTTP_STATUS.BAD_REQUEST) {
    return rejectedFailure(host, status, boundedGithubMessages(messages, token))
  }
  return invalidResponseFailure(host, `it answered with HTTP ${status}.`)
}

/**
 * The failure an HTTP status means, or null for a 2xx or 304 answer the caller reads further.
 */
export function httpStatusFailure(context: GithubResponseContext, answer: GithubHttpAnswer) {
  if (isSuccessStatus(answer.status) || answer.status === HTTP_STATUS.NOT_MODIFIED) return null
  const messages = restErrorMessages(answer.body)
  return rateLimitFailure(context, answer, messages) ?? statusFailure(context, answer, messages)
}
