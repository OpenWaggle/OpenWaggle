import { type DecodingSchema, decodeUnknownResult, getParseIssuePaths } from '@shared/schema'
import * as Result from 'effect/Result'
import type { GithubApiEndpoints } from './github-api-endpoints'
import type { GithubCachedBody } from './github-api-etag-cache'
import {
  type GithubApiResult,
  githubApiFailed,
  githubApiSuccess,
  invalidResponseFailure,
} from './github-api-failure'
import {
  exchange,
  type GithubApiAuth,
  type GithubExchange,
  type GithubExchangeDependencies,
  type GithubRequestOptions,
  requestOptions,
  settleFailure,
} from './github-api-exchange'
import type { GithubJsonValue } from './github-api-graphql'
import { httpStatusFailure, parseJsonBody } from './github-api-response'
import { HTTP_STATUS } from './github-api-status'

export type GithubRestMethod = 'GET' | 'HEAD' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

export interface GithubRestRequest extends GithubRequestOptions {
  readonly method?: GithubRestMethod
  /** Under the REST base, starting with `/`: `/repos/{owner}/{repo}/pulls`. */
  readonly path: string
  readonly query?: Readonly<Record<string, string | number | boolean | undefined>>
  readonly body?: GithubJsonValue
  /** Defaults to `application/vnd.github+json`. */
  readonly accept?: string
  /**
   * The ETag of a body the caller already holds. Without it, a GET still revalidates the body
   * the client cached. A 304 costs no primary quota.
   */
  readonly etag?: string
}

export interface GithubRestJsonRequest<T> extends GithubRestRequest {
  /** Decodes the JSON body; an empty body decodes as `null`. */
  readonly schema: DecodingSchema<T>
}

export interface GithubRestTextRequest extends GithubRestRequest {
  /** At most this many bytes are kept. Defaults to 1 MiB, and is capped at 16 MiB. */
  readonly maxBytes?: number
  /** Keep the end of the body rather than its start, for a check log. */
  readonly tail?: boolean
}

export type GithubRestReply<T> =
  | {
      readonly kind: 'data'
      readonly status: number
      readonly data: T
      readonly etag: string | null
      /** The `link` header, for pagination. */
      readonly link: string | null
      /** GitHub answered 304 and `data` is the cached body. */
      readonly notModified: boolean
      /** Only part of a text body was kept (`maxBytes`). Always false for JSON. */
      readonly truncated: boolean
    }
  /** GitHub answered 304 to the caller's own `etag` and the client holds no copy of the body. */
  | { readonly kind: 'not-modified'; readonly etag: string }

const JSON_MAX_BYTES = 16 * 1024 * 1024
const TEXT_DEFAULT_MAX_BYTES = 1024 * 1024
const TEXT_MAX_BYTES = 16 * 1024 * 1024
const MAX_ISSUE_PATHS = 3
const DEFAULT_ACCEPT = 'application/vnd.github+json'

/** `.`, `..` or their escaped forms, which a URL collapses into its parent. */
const DOT_SEGMENT = /^(?:\.|%2e){1,2}$/iu

/**
 * Whether every segment of `path` (after its leading `/`) is one a URL keeps as written: not
 * empty, not `.` or `..` in any escaped form.
 */
function keepsEverySegment(path: string) {
  return path
    .slice(1)
    .split('/')
    .every((segment) => segment !== '' && !DOT_SEGMENT.test(segment))
}

/**
 * The full URL of `path` under the REST base, or null when it would leave it or when the URL
 * would not keep it as written: `new URL` collapses `.` and `..`, so `…/contents/../../user` would
 * reach another endpoint, on github.com as on any host.
 */
function restUrl(endpoints: GithubApiEndpoints, request: GithubRestRequest) {
  if (!request.path.startsWith('/') || request.path.startsWith('//')) return null
  const pathOnly = request.path.split(/[?#]/u)[0] ?? ''
  if (!keepsEverySegment(pathOnly)) return null
  const target = `${endpoints.restBase}${request.path}`
  if (!URL.canParse(target)) return null
  const url = new URL(target)
  // The REST base is the origin, or the origin and a path (`/api/v3` on Enterprise Server).
  const basePath = endpoints.restBase.slice(endpoints.origin.length)
  if (url.origin !== endpoints.origin || url.pathname !== `${basePath}${pathOnly}`) return null
  for (const [name, value] of Object.entries(request.query ?? {})) {
    if (value !== undefined) url.searchParams.set(name, String(value))
  }
  return url.toString()
}

/** Which quota a REST path spends. */
function restResource(path: string) {
  if (path.startsWith('/search/code')) return 'code_search'
  return path.startsWith('/search/') ? 'search' : 'core'
}

/** For logs: the method and path without the query, which can carry a search term. */
function restOperation(method: string, path: string) {
  return `${method} ${path.split('?')[0] ?? ''}`
}

interface RestBodyMode<T> {
  readonly maxBytes: number
  readonly tail: boolean
  /** Turns the body text into data, or returns a failure detail. */
  readonly read: (
    body: string,
    truncated: boolean,
  ) => { ok: true; data: T } | { ok: false; detail: string }
}

interface Revalidation {
  readonly cacheable: boolean
  readonly key: (prepared: Pick<GithubExchange, 'fingerprint' | 'url'>) => string
  /** The body the client cached for this URL, read once the URL and token are known. */
  cached: GithubCachedBody | null
}

/**
 * The body an answer stands for: its own, or for a 304 the cached one; `caller` when only the
 * caller holds it. Keeps a fresh 200 body with an ETag for the next revalidation.
 */
function answerBody(
  dependencies: GithubExchangeDependencies,
  exchanged: GithubExchange,
  request: GithubRestRequest,
  revalidation: Revalidation,
) {
  const { answer } = exchanged
  const { cached } = revalidation
  if (answer.status === HTTP_STATUS.NOT_MODIFIED) {
    const sentEtag = request.etag ?? cached?.etag
    if (cached !== null && cached.etag === sentEtag) {
      return { kind: 'body', body: cached.body, link: cached.link, etag: cached.etag } as const
    }
    return request.etag === undefined
      ? ({ kind: 'unexpected' } as const)
      : ({ kind: 'caller', etag: request.etag } as const)
  }
  const body = answer.body
  const link = answer.headers.get('link')
  const etag = answer.headers.get('etag')
  const keep = revalidation.cacheable && etag !== null && !answer.truncated
  if (keep && answer.status === HTTP_STATUS.OK) {
    dependencies.etags.set(revalidation.key(exchanged), { etag, body, link })
  }
  return { kind: 'body', body, link, etag } as const
}

/** The reply an answer that passed its status check makes, or the failure it reports. */
function readRestAnswer<T>(
  dependencies: GithubExchangeDependencies,
  exchanged: GithubExchange,
  request: GithubRestRequest,
  input: { readonly mode: RestBodyMode<T>; readonly revalidation: Revalidation },
) {
  type Reply = GithubApiResult<GithubRestReply<T>>
  const { answer, context } = exchanged
  const kept = answerBody(dependencies, exchanged, request, input.revalidation)
  if (kept.kind === 'unexpected') {
    return githubApiFailed(
      invalidResponseFailure(context.host, 'it answered 304 to a request without an ETag.'),
    )
  }
  if (kept.kind === 'caller') {
    const reply: Reply = githubApiSuccess({ kind: 'not-modified', etag: kept.etag })
    return reply
  }
  const read = input.mode.read(kept.body, answer.truncated)
  if (!read.ok) return githubApiFailed(invalidResponseFailure(context.host, read.detail))
  const reply: Reply = githubApiSuccess({
    kind: 'data',
    status: answer.status,
    data: read.data,
    etag: kept.etag,
    link: kept.link,
    notModified: answer.status === HTTP_STATUS.NOT_MODIFIED,
    truncated: answer.truncated,
  })
  return reply
}

async function runRest<T>(
  dependencies: GithubExchangeDependencies,
  auth: GithubApiAuth,
  request: GithubRestRequest,
  mode: RestBodyMode<T>,
) {
  const method = request.method ?? 'GET'
  const accept = request.accept ?? DEFAULT_ACCEPT
  const operation = restOperation(method, request.path)
  const revalidation: Revalidation = {
    cacheable: method === 'GET' && !mode.tail,
    // The key holds the token's fingerprint, so one account never reads another's body.
    key: (prepared) => `${prepared.fingerprint}\0${prepared.url}\0${accept}`,
    cached: null,
  }
  const exchanged = await exchange(
    dependencies,
    auth,
    {
      operation,
      method,
      url: (endpoints) => restUrl(endpoints, request),
      headers: {
        accept,
        ...(request.body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: request.body === undefined ? null : JSON.stringify(request.body),
      resource: restResource(request.path),
      idempotent: method === 'GET' || method === 'HEAD',
      maxBytes: mode.maxBytes,
      tail: mode.tail,
      ...requestOptions(request),
    },
    (prepared) => {
      if (!revalidation.cacheable) return {}
      revalidation.cached = dependencies.etags.get(revalidation.key(prepared))
      const etag = request.etag ?? revalidation.cached?.etag
      return etag === undefined ? {} : { 'if-none-match': etag }
    },
  )
  if (!exchanged.ok) return exchanged
  const { answer, context, fingerprint } = exchanged.value
  const statusFailure = httpStatusFailure(context, answer)
  const read =
    statusFailure === null
      ? readRestAnswer(dependencies, exchanged.value, request, { mode, revalidation })
      : githubApiFailed(statusFailure)
  if (read.ok) return read
  return settleFailure(dependencies, { auth, fingerprint, operation }, read.failure)
}

/** A REST call whose body is JSON, decoded with `request.schema`. */
export function runGithubRestJson<T>(
  dependencies: GithubExchangeDependencies,
  auth: GithubApiAuth,
  request: GithubRestJsonRequest<T>,
) {
  return runRest<T>(dependencies, auth, request, {
    maxBytes: JSON_MAX_BYTES,
    tail: false,
    read: (body, truncated) => {
      if (truncated) return { ok: false, detail: 'the answer is larger than 16 MiB.' }
      const parsed = body.trim() === '' ? { ok: true, value: null } : parseJsonBody(body)
      if (!parsed.ok) return { ok: false, detail: 'the answer is not JSON.' }
      const decoded = decodeUnknownResult(request.schema, parsed.value)
      if (Result.isSuccess(decoded)) return { ok: true, data: decoded.success }
      const paths = getParseIssuePaths(decoded.failure) ?? []
      return {
        ok: false,
        detail: `its body does not match the request (${paths.slice(0, MAX_ISSUE_PATHS).join(', ')}).`,
      }
    },
  })
}

/** A REST call whose body is text, such as a check log, capped at `maxBytes` from the start or the end. */
export function runGithubRestText(
  dependencies: GithubExchangeDependencies,
  auth: GithubApiAuth,
  request: GithubRestTextRequest,
) {
  const maxBytes = Math.min(Math.max(1, request.maxBytes ?? TEXT_DEFAULT_MAX_BYTES), TEXT_MAX_BYTES)
  return runRest<string>(dependencies, auth, request, {
    maxBytes,
    tail: request.tail === true,
    read: (body) => ({ ok: true, data: body }),
  })
}
