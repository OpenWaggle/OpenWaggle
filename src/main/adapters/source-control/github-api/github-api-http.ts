import {
  abortedFailure,
  type GithubApiFailure,
  invalidResponseFailure,
  networkFailure,
  timeoutFailure,
} from './github-api-failure'
import { HTTP_STATUS } from './github-api-status'

/**
 * The `fetch` the client sends through. The Session Host passes Node's global `fetch`; the
 * trusted-main extension egress guard wraps that global, but lets a request through untouched
 * unless it starts inside a trusted-main extension's own code, so the client never trips it.
 */
export type GithubApiFetch = (url: string, init: RequestInit) => Promise<Response>

export interface GithubHttpRequest {
  readonly host: string
  readonly url: string
  readonly method: string
  /** Sent to the API origin only; dropped, with Authorization, on a redirect elsewhere. */
  readonly headers: Readonly<Record<string, string>>
  readonly body: string | null
  /** The API origin: the only one that ever receives the Authorization header. */
  readonly origin: string
  readonly maxBytes: number
  /** Keep the last `maxBytes` of the body instead of the first. */
  readonly tail: boolean
  readonly timeoutMs: number
  readonly signal?: AbortSignal
  /** A read that may be sent again once if the connection drops. */
  readonly idempotent: boolean
}

export interface GithubHttpAnswer {
  readonly status: number
  readonly headers: Headers
  readonly body: string
  /** The body was longer than `maxBytes` and only part of it was kept. */
  readonly truncated: boolean
}

export type GithubHttpOutcome =
  | { readonly ok: true; readonly answer: GithubHttpAnswer }
  | { readonly ok: false; readonly failure: GithubApiFailure }

export const REDIRECT_STATUSES: ReadonlySet<number> = new Set<number>([
  HTTP_STATUS.MOVED_PERMANENTLY,
  HTTP_STATUS.FOUND,
  HTTP_STATUS.SEE_OTHER,
  HTTP_STATUS.TEMPORARY_REDIRECT,
  HTTP_STATUS.PERMANENT_REDIRECT,
])
const MAX_REDIRECTS = 5
const UTF8_CONTINUATION_MASK = 0xc0
const UTF8_CONTINUATION = 0x80
const REPLACEMENT = '\uFFFD'

/**
 * Sends one request: follows redirects itself, applies the deadline to the headers and the
 * body together, and sends an idempotent read once more if the connection drops. Never throws.
 */
export async function sendGithubHttp(fetch: GithubApiFetch, request: GithubHttpRequest) {
  const first = await attempt(fetch, request)
  if (first.ok || first.failure.kind !== 'network' || !request.idempotent) return first
  return attempt(fetch, request)
}

async function attempt(fetch: GithubApiFetch, request: GithubHttpRequest) {
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, request.timeoutMs)
  const forwardAbort = () => controller.abort()
  request.signal?.addEventListener('abort', forwardAbort, { once: true })
  try {
    if (request.signal?.aborted === true) return failed(abortedFailure(request.host))
    return await followRedirects(fetch, request, controller.signal)
  } catch (error) {
    if (request.signal?.aborted === true) return failed(abortedFailure(request.host))
    if (timedOut) return failed(timeoutFailure(request.host, request.timeoutMs))
    return failed(networkFailure(request.host, networkErrorCode(error), proxyFailure(error)))
  } finally {
    clearTimeout(timer)
    request.signal?.removeEventListener('abort', forwardAbort)
  }
}

function failed(failure: GithubApiFailure) {
  const outcome: GithubHttpOutcome = { ok: false, failure }
  return outcome
}

async function followRedirects(
  fetch: GithubApiFetch,
  request: GithubHttpRequest,
  signal: AbortSignal,
) {
  let url = request.url
  let method = request.method
  let body = request.body
  let headers: Readonly<Record<string, string>> = request.headers
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const response = await fetch(url, {
      method,
      headers,
      ...(body === null ? {} : { body }),
      redirect: 'manual',
      signal,
    })
    const location = response.headers.get('location')
    if (!REDIRECT_STATUSES.has(response.status) || location === null) {
      const read = await readBody(response, request.maxBytes, request.tail)
      const outcome: GithubHttpOutcome = {
        ok: true,
        answer: { status: response.status, headers: response.headers, ...read },
      }
      return outcome
    }
    await response.body?.cancel()
    if (!URL.canParse(location, url)) {
      return failed(invalidResponseFailure(request.host, 'it redirected to an invalid address.'))
    }
    const next = new URL(location, url)
    if (next.protocol !== 'https:') {
      return failed(
        invalidResponseFailure(request.host, 'it redirected to an address that is not HTTPS.'),
      )
    }
    // Once a redirect leaves the API origin the token stays behind, for every later hop too.
    if (next.origin !== request.origin) headers = withoutCredentials(headers)
    if (
      response.status === HTTP_STATUS.SEE_OTHER ||
      ((response.status === HTTP_STATUS.MOVED_PERMANENTLY ||
        response.status === HTTP_STATUS.FOUND) &&
        method === 'POST')
    ) {
      method = 'GET'
      body = null
      headers = withoutHeader(headers, 'content-type')
    }
    url = next.toString()
  }
  return failed(invalidResponseFailure(request.host, 'it redirected too many times.'))
}

function withoutHeader(headers: Readonly<Record<string, string>>, name: string) {
  return Object.fromEntries(Object.entries(headers).filter(([key]) => key.toLowerCase() !== name))
}

function withoutCredentials(headers: Readonly<Record<string, string>>) {
  return withoutHeader(
    withoutHeader(withoutHeader(headers, 'authorization'), 'cookie'),
    'proxy-authorization',
  )
}

/** The chunks a body read keeps: the first `maxBytes`, or the last ones when reading the tail. */
function boundedChunks(maxBytes: number, tail: boolean) {
  const chunks: Uint8Array[] = []
  let kept = 0
  let truncated = false
  const firstLength = () => chunks[0]?.byteLength ?? 0
  return {
    /** Adds a chunk; false once the start of the body is full and reading can stop. */
    add(chunk: Uint8Array) {
      if (!tail && kept + chunk.byteLength > maxBytes) {
        chunks.push(chunk.subarray(0, maxBytes - kept))
        kept = maxBytes
        truncated = true
        return false
      }
      chunks.push(chunk)
      kept += chunk.byteLength
      while (tail && chunks.length > 1 && kept - firstLength() >= maxBytes) {
        kept -= chunks.shift()?.byteLength ?? 0
        truncated = true
      }
      return true
    },
    /** The kept bytes and whether any were dropped. */
    result() {
      const bytes = concat(chunks, kept)
      if (!tail || bytes.byteLength <= maxBytes) return { bytes, truncated }
      return { bytes: bytes.subarray(bytes.byteLength - maxBytes), truncated: true }
    },
  }
}

/** The first or last `maxBytes` of a body, read as a stream so memory stays bounded. */
async function readBody(response: Response, maxBytes: number, tail: boolean) {
  const reader = response.body?.getReader()
  if (reader === undefined) return { body: '', truncated: false }
  const kept = boundedChunks(maxBytes, tail)
  let reading = true
  while (reading) {
    const { done, value } = await reader.read()
    if (done) break
    reading = kept.add(value)
  }
  if (!reading) await reader.cancel()
  const { bytes, truncated } = kept.result()
  return { body: decodeUtf8(bytes, truncated, tail), truncated }
}

function concat(chunks: readonly Uint8Array[], length: number) {
  const bytes = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

/** UTF-8 text of `bytes`, without the half character a cut leaves at its edge. */
function decodeUtf8(bytes: Uint8Array, truncated: boolean, tail: boolean) {
  if (!truncated) return new TextDecoder().decode(bytes)
  if (tail) {
    let start = 0
    while (
      start < bytes.byteLength &&
      ((bytes[start] ?? 0) & UTF8_CONTINUATION_MASK) === UTF8_CONTINUATION
    ) {
      start++
    }
    return new TextDecoder().decode(bytes.subarray(start))
  }
  const text = new TextDecoder().decode(bytes)
  return text.endsWith(REPLACEMENT) ? text.slice(0, -REPLACEMENT.length) : text
}

/** The system error code of a failed fetch (`ECONNRESET`), never its message, which can hold a URL. */
function networkErrorCode(error: unknown) {
  for (const candidate of [error, causeOf(error)]) {
    if (typeof candidate === 'object' && candidate !== null && 'code' in candidate) {
      const { code } = candidate
      if (typeof code === 'string' && /^[A-Z][A-Z0-9_]{1,40}$/u.test(code)) return code
    }
  }
  return null
}

/** The Host's proxy names itself in a failure to reach it (`host-proxy-dispatcher.ts`). */
function proxyFailure(error: unknown) {
  for (const candidate of [error, causeOf(error)]) {
    if (candidate instanceof Error && candidate.message.startsWith('The proxy ')) {
      return candidate.message
    }
  }
  return null
}

function causeOf(error: unknown) {
  return error instanceof Error ? error.cause : undefined
}
