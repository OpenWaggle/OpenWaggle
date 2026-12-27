import type { JsonValue } from '@shared/types/json'
import { createLogger } from '../../../logger'
import {
  type GithubApiFetch,
  type GithubHttpAnswer,
  sendGithubHttp,
} from '../github-api/github-api-http'
import { githubTokenFingerprint } from '../github-api/github-api-rate-limit'
import { HTTP_STATUS, isSuccessStatus } from '../github-api/github-api-status'
import {
  type SourceApiFailure,
  sourceFailureFromStatus,
  sourceTransportFailure,
  unsentFailure,
  waitingFailure,
} from './source-api-failure'

/*
 * TanStack Source's REST API (`https://<host>/api/v1`, `Authorization: Bearer`), through the
 * Host's `fetch`. Each call takes the host and the token, answers a typed reply or a typed
 * failure, and never throws. A redirect away from the host's origin drops the token, a dropped
 * connection sends a read once more, and after a 429 the host and token wait until the time
 * Source named before anything else goes out.
 */

const logger = createLogger('tanstack-source-api')

const API_PREFIX = '/api/v1'
const DEFAULT_TIMEOUT_MS = 30_000
/** A JSON answer larger than this is cut and fails to parse, rather than filling memory. */
const DEFAULT_MAX_BYTES = 16 * 1024 * 1024
const USER_AGENT = 'OpenWaggle'

export type SourceMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

export interface SourceAuth {
  readonly host: string
  readonly token: string
}

export interface SourceRequest {
  readonly method?: SourceMethod
  /** Below `/api/v1`, starting with `/`; each part already escaped. */
  readonly path: string
  readonly query?: Readonly<Record<string, string | number | boolean | undefined>>
  readonly body?: JsonValue
  readonly accept?: string
  /** Sent as `Last-Event-ID` and the like; never an Authorization header. */
  readonly headers?: Readonly<Record<string, string>>
  readonly maxBytes?: number
  /** Keep the last `maxBytes` of the body instead of the first. */
  readonly tail?: boolean
}

export type SourceApiResult =
  | { readonly ok: true; readonly answer: GithubHttpAnswer }
  | { readonly ok: false; readonly failure: SourceApiFailure }

export interface SourceApiClientOptions {
  /** The Host's `fetch`. */
  readonly fetch: GithubApiFetch
  /** Called after Source answers 401 to `token`, so the resolver drops a cached token. */
  readonly onUnauthorized: (host: string, token: string) => void
  /** Epoch milliseconds; tests pass a fake clock. */
  readonly now?: () => number
  readonly timeoutMs?: number
}

/** The origin of `host`, or null when `host` is not a host name with an optional port. */
export function sourceOrigin(host: string) {
  if (!URL.canParse(`https://${host}`)) return null
  const url = new URL(`https://${host}`)
  if (url.host !== host.toLowerCase() || url.username !== '' || url.password !== '') return null
  return url.origin
}

function queryString(query: SourceRequest['query']) {
  const params = new URLSearchParams()
  for (const [name, value] of Object.entries(query ?? {})) {
    if (value !== undefined) params.set(name, String(value))
  }
  const text = params.toString()
  return text === '' ? '' : `?${text}`
}

function requestHeaders(auth: SourceAuth, request: SourceRequest) {
  return {
    ...request.headers,
    accept: request.accept ?? 'application/json',
    'user-agent': USER_AGENT,
    ...(request.body === undefined ? {} : { 'content-type': 'application/json' }),
    authorization: `Bearer ${auth.token}`,
  }
}

export function createSourceApiClient(options: SourceApiClientOptions) {
  const now = options.now ?? Date.now
  /** When each host and token may send again after a 429, keyed without the token itself. */
  const waits = new Map<string, number>()
  const waitKey = (auth: SourceAuth) => `${auth.host}\n${githubTokenFingerprint(auth.token)}`

  const settle = (auth: SourceAuth, request: SourceRequest, answer: GithubHttpAnswer) => {
    if (isSuccessStatus(answer.status)) {
      const result: SourceApiResult = { ok: true, answer }
      return result
    }
    const failure = sourceFailureFromStatus(auth, answer, now())
    if (answer.status === HTTP_STATUS.UNAUTHORIZED) {
      try {
        options.onUnauthorized(auth.host, auth.token)
      } catch (error) {
        logger.warn('Dropping a refused TanStack Source token failed', {
          host: auth.host,
          error: error instanceof Error ? error.name : typeof error,
        })
      }
    }
    if (failure.kind === 'rate-limited' && failure.retryAt !== null) {
      waits.set(waitKey(auth), failure.retryAt)
    }
    logger.info('TanStack Source refused a request', {
      host: auth.host,
      method: request.method ?? 'GET',
      status: answer.status,
    })
    const result: SourceApiResult = { ok: false, failure }
    return result
  }

  /** Sends one request. Never throws. */
  const send = async (auth: SourceAuth, request: SourceRequest) => {
    const origin = sourceOrigin(auth.host)
    if (origin === null) {
      return failed(unsentFailure(auth.host, 'it is not a host name.'))
    }
    const until = waits.get(waitKey(auth))
    if (until !== undefined && until > now()) return failed(waitingFailure(auth.host, until))
    if (until !== undefined) waits.delete(waitKey(auth))
    const method = request.method ?? 'GET'
    const sent = await sendGithubHttp(options.fetch, {
      host: auth.host,
      url: `${origin}${API_PREFIX}${request.path}${queryString(request.query)}`,
      method,
      headers: requestHeaders(auth, request),
      body: request.body === undefined ? null : JSON.stringify(request.body),
      origin,
      maxBytes: request.maxBytes ?? DEFAULT_MAX_BYTES,
      tail: request.tail === true,
      timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      idempotent: method === 'GET',
    })
    if (!sent.ok) return failed(sourceTransportFailure(auth.host, sent.failure))
    return settle(auth, request, sent.answer)
  }

  return { send }
}

function failed(failure: SourceApiFailure) {
  const result: SourceApiResult = { ok: false, failure }
  return result
}

export type SourceApiClient = ReturnType<typeof createSourceApiClient>
