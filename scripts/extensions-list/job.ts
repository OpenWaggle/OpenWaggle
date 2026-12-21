/**
 * What the extension-list job (../extensions-list.ts) is given, and its bounded reads: every
 * request has a timeout and every body a size limit, and a read that may succeed on the next
 * run (a network failure, a timeout, a 429 or a 5xx) throws {@link TransientReadError}.
 */
import { isMatching, P } from '@diegogbrisa/ts-match'

export type ListFetch = (url: string, init: RequestInit) => Promise<Response>

export interface ListJobEnvironment {
  /** The endpoint's bearer token. Without it the job does nothing and succeeds. */
  readonly EXTENSIONS_LIST_TOKEN?: string
  /** The workflow token, for GitHub search and contents. */
  readonly GITHUB_TOKEN?: string
  /** Optional endpoint override, for local testing. */
  readonly EXTENSIONS_LIST_URL?: string
  /**
   * `1` publishes a list that drops more of the published entries than the job allows, once a
   * maintainer has checked the extensions are really gone. Never set by the workflow.
   */
  readonly EXTENSIONS_LIST_ALLOW_DROP?: string
}

export interface ListJobOptions {
  readonly fetch: ListFetch
  readonly env: ListJobEnvironment
  readonly log: (line: string) => void
  readonly now: () => number
}

export const LIST_JOB_USER_AGENT = 'openwaggle-extensions-list'
export const REQUEST_TIMEOUT_MS = 30_000
const HTTP_NOT_FOUND = 404
const HTTP_TOO_MANY_REQUESTS = 429
const HTTP_SERVER_ERROR = 500
const ERROR_PREVIEW_LENGTH = 300

/** A read that failed for a reason the next run may not meet. */
export class TransientReadError extends Error {}

/** A candidate that is not listed, for a reason its author can fix. */
export class SkippedCandidate extends Error {}

const hasCode = isMatching({ code: P.string })

/** A trimmed setting, or `undefined` when it is unset or blank. */
export function configured(value: string | undefined) {
  const trimmed = value?.trim()
  return trimmed === undefined || trimmed === '' ? undefined : trimmed
}

function failureReason(error: unknown) {
  if (!(error instanceof Error)) return String(error)
  const cause: unknown = error.cause
  return hasCode(cause) ? `${error.message}: ${cause.code}` : error.message
}

async function cancelBody(response: Response) {
  try {
    await response.body?.cancel()
  } catch {
    // The body is abandoned either way.
    return
  }
}

/** The body's bytes, refusing more than `maxBytes` before reading them all. */
async function boundedBytes(response: Response, url: string, maxBytes: number) {
  const reader = response.body?.getReader()
  if (reader === undefined) return new Uint8Array()
  const chunks: Uint8Array[] = []
  let total = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > maxBytes) {
      await reader.cancel()
      throw new SkippedCandidate(`${url} is larger than ${String(maxBytes)} bytes`)
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks)
}

export type BytesRead =
  | { readonly found: true; readonly bytes: Uint8Array; readonly headers: Headers }
  | { readonly found: false }

/**
 * GETs `url`: its bytes, or `found: false` for a 404. Any other refusal throws, a transient one
 * as {@link TransientReadError}.
 */
export async function readBytes(
  options: ListJobOptions,
  url: string,
  headers: Readonly<Record<string, string>>,
  maxBytes: number,
) {
  let response: Response
  try {
    response = await options.fetch(url, {
      headers: { 'User-Agent': LIST_JOB_USER_AGENT, ...headers },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
  } catch (error) {
    throw new TransientReadError(`${url} could not be read (${failureReason(error)})`)
  }
  if (response.status === HTTP_NOT_FOUND) {
    await cancelBody(response)
    const missing: BytesRead = { found: false }
    return missing
  }
  if (!response.ok) {
    const preview = (await response.text()).slice(0, ERROR_PREVIEW_LENGTH)
    const message = `${url} answered ${String(response.status)}: ${preview}`
    const transient =
      response.status === HTTP_TOO_MANY_REQUESTS || response.status >= HTTP_SERVER_ERROR
    throw transient ? new TransientReadError(message) : new Error(message)
  }
  let bytes: Uint8Array
  try {
    bytes = await boundedBytes(response, url, maxBytes)
  } catch (error) {
    if (error instanceof SkippedCandidate) throw error
    throw new TransientReadError(`${url} could not be read (${failureReason(error)})`)
  }
  const read: BytesRead = { found: true, bytes, headers: response.headers }
  return read
}

/** Parses JSON text, or `undefined` when it is not JSON. */
export function parseJson(text: string) {
  try {
    const parsed: unknown = JSON.parse(text)
    return parsed
  } catch {
    return undefined
  }
}

export type JsonRead =
  | { readonly found: true; readonly body: unknown; readonly headers: Headers }
  | { readonly found: false }

/** {@link readBytes} as JSON; a body that is not JSON throws. */
export async function readJson(
  options: ListJobOptions,
  url: string,
  headers: Readonly<Record<string, string>>,
  maxBytes: number,
) {
  const read = await readBytes(options, url, headers, maxBytes)
  if (!read.found) return read
  const text = Buffer.from(read.bytes).toString('utf8')
  const body = parseJson(text)
  if (body === undefined) throw new Error(`${url} did not answer JSON`)
  const json: JsonRead = { found: true, body, headers: read.headers }
  return json
}

/** Runs `work` on every item, at most `limit` at a time, keeping the items' order. */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  work: (item: T) => Promise<R>,
) {
  const results: R[] = []
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const index = next
      next += 1
      const item = items[index]
      if (item !== undefined) results[index] = await work(item)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return results
}
