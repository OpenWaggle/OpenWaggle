import { createLogger } from '../../../logger'
import { type GithubApiEndpoints, githubApiEndpoints } from './github-api-endpoints'
import type { GithubEtagCache } from './github-api-etag-cache'
import {
  abortedFailure,
  type GithubApiFailure,
  type GithubApiResult,
  githubApiFailed,
  githubApiSuccess,
  rateLimitedFailure,
  secondaryRateLimitFailure,
  unauthenticatedFailure,
  unsentFailure,
} from './github-api-failure'
import { type GithubApiFetch, type GithubHttpAnswer, sendGithubHttp } from './github-api-http'
import {
  type GithubRateLimitBudget,
  type GithubRequestPriority,
  githubTokenFingerprint,
  quotaFromHeaders,
} from './github-api-rate-limit'
import type { GithubResponseContext } from './github-api-response'
import type { GithubHostSlots } from './github-api-slots'

const logger = createLogger('github-api')

/** Which host to call and the token to call it with. The client never looks a token up. */
export interface GithubApiAuth {
  readonly host: string
  readonly token: string
}

/** Options every call takes. */
export interface GithubRequestOptions {
  /** `background` for polls: held back while the quota is in its reserve. Defaults to `foreground`. */
  readonly priority?: GithubRequestPriority
  readonly signal?: AbortSignal
  /** Covers the headers and the whole body. Defaults to the client's timeout. */
  readonly timeoutMs?: number
}

/** The options of `request` that are set, for an exchange request. */
export function requestOptions(request: GithubRequestOptions) {
  return {
    ...(request.priority === undefined ? {} : { priority: request.priority }),
    ...(request.signal === undefined ? {} : { signal: request.signal }),
    ...(request.timeoutMs === undefined ? {} : { timeoutMs: request.timeoutMs }),
  }
}

/** What the client shares between its GraphQL and REST calls. */
export interface GithubExchangeDependencies {
  readonly fetch: GithubApiFetch
  readonly now: () => number
  readonly timeoutMs: number
  readonly userAgent: string
  readonly budget: GithubRateLimitBudget
  readonly slots: GithubHostSlots
  readonly etags: GithubEtagCache
  readonly onUnauthorized?: (host: string, token: string) => void | Promise<void>
}

export interface GithubExchangeRequest extends GithubRequestOptions {
  /** For logs: `GET /repos/{owner}/{repo}/pulls` or a GraphQL operation name. No query, no token. */
  readonly operation: string
  readonly method: string
  readonly url: (endpoints: GithubApiEndpoints) => string | null
  readonly headers: Readonly<Record<string, string>>
  readonly body: string | null
  readonly resource: string
  readonly idempotent: boolean
  readonly maxBytes: number
  readonly tail: boolean
}

export interface GithubExchange {
  readonly answer: GithubHttpAnswer
  readonly context: GithubResponseContext
  readonly fingerprint: string
  readonly endpoints: GithubApiEndpoints
  readonly url: string
}

const GITHUB_API_VERSION = '2022-11-28'
/** The wait a refused request with no reset time assumes before the quota is read again. */
const UNKNOWN_RESET_WAIT_MS = 60_000

/**
 * Records what a failure says about the token and its quota, tells the caller's
 * `onUnauthorized`, logs it without the token or the URL, and returns it as a result.
 */
export function settleFailure(
  dependencies: GithubExchangeDependencies,
  input: { readonly auth: GithubApiAuth; readonly fingerprint: string; readonly operation: string },
  failure: GithubApiFailure,
) {
  const { budget, now } = dependencies
  const host = failure.host
  if (failure.kind === 'secondary-rate-limit') {
    budget.pause(host, input.fingerprint, failure.retryAt)
  }
  if (failure.kind === 'rate-limited' && failure.resource !== null) {
    // A GraphQL refusal can arrive without quota headers; remember that the quota is spent.
    budget.observe(host, input.fingerprint, {
      resource: failure.resource,
      limit: 1,
      remaining: 0,
      resetAt: failure.retryAt ?? now() + UNKNOWN_RESET_WAIT_MS,
    })
  }
  if (failure.kind === 'unauthenticated') notifyUnauthorized(dependencies, input.auth)
  if (failure.kind !== 'aborted') {
    logger.warn('GitHub API request failed', {
      host,
      operation: input.operation,
      kind: failure.kind,
      ...('status' in failure ? { status: failure.status } : {}),
    })
  }
  return githubApiFailed(failure)
}

function notifyUnauthorized(dependencies: GithubExchangeDependencies, auth: GithubApiAuth) {
  const hook = dependencies.onUnauthorized
  if (hook === undefined) return
  const host = githubApiEndpoints(auth.host)?.host ?? auth.host
  try {
    Promise.resolve(hook(host, auth.token)).catch(() => {
      logger.warn('The unauthorized hook failed', { host })
    })
  } catch {
    logger.warn('The unauthorized hook failed', { host })
  }
}

function heldFailure(
  dependencies: GithubExchangeDependencies,
  host: string,
  fingerprint: string,
  request: GithubExchangeRequest,
) {
  const hold = dependencies.budget.hold(
    host,
    fingerprint,
    request.resource,
    request.priority ?? 'foreground',
  )
  if (hold === null) return null
  return hold.kind === 'secondary'
    ? secondaryRateLimitFailure(host, hold.retryAt, dependencies.now())
    : rateLimitedFailure({ host, resource: hold.resource, retryAt: hold.retryAt })
}

/**
 * Sends one request to the API of `auth.host` with the token, past the rate-limit budget and the
 * host's concurrency cap, and records the quota the answer reports. The answer comes back for
 * the caller to read; a failure before or during sending comes back as a result. Never throws.
 */
export async function exchange(
  dependencies: GithubExchangeDependencies,
  auth: GithubApiAuth,
  request: GithubExchangeRequest,
  /** Headers that depend on the URL and the token, such as `if-none-match` from the ETag cache. */
  preparedHeaders: (prepared: {
    readonly fingerprint: string
    readonly url: string
  }) => Readonly<Record<string, string>> = () => ({}),
) {
  const endpoints = githubApiEndpoints(auth.host)
  if (endpoints === null) {
    return githubApiFailed(unsentFailure('the source control host', 'it is not a valid host name.'))
  }
  const { host } = endpoints
  const fingerprint = githubTokenFingerprint(auth.token)
  const settle = { auth, fingerprint, operation: request.operation }
  if (auth.token.trim() === '') {
    return settleFailure(dependencies, settle, unauthenticatedFailure(host))
  }
  const url = request.url(endpoints)
  if (url === null) {
    return githubApiFailed(unsentFailure(host, 'the request path is not under the API address.'))
  }
  const held = heldFailure(dependencies, host, fingerprint, request)
  if (held !== null) return githubApiFailed(held)
  const release = await dependencies.slots.acquire(host, request.signal)
  if (release === null) return githubApiFailed(abortedFailure(host))
  try {
    const sent = await sendGithubHttp(dependencies.fetch, {
      host,
      url,
      method: request.method,
      headers: {
        ...request.headers,
        ...preparedHeaders({ fingerprint, url }),
        authorization: `Bearer ${auth.token}`,
        'user-agent': dependencies.userAgent,
        'x-github-api-version': GITHUB_API_VERSION,
      },
      body: request.body,
      origin: endpoints.origin,
      maxBytes: request.maxBytes,
      tail: request.tail,
      timeoutMs: request.timeoutMs ?? dependencies.timeoutMs,
      ...(request.signal === undefined ? {} : { signal: request.signal }),
      idempotent: request.idempotent,
    })
    if (!sent.ok) return settleFailure(dependencies, settle, sent.failure)
    const quota = quotaFromHeaders(sent.answer.headers, request.resource)
    if (quota !== null) dependencies.budget.observe(host, fingerprint, quota)
    const context: GithubResponseContext = {
      host,
      token: auth.token,
      now: dependencies.now(),
      resource: request.resource,
    }
    const result: GithubApiResult<GithubExchange> = githubApiSuccess({
      answer: sent.answer,
      context,
      fingerprint,
      endpoints,
      url,
    })
    return result
  } finally {
    release()
  }
}
