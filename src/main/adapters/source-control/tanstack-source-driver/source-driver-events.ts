import type { ChangeRequestTarget } from '@shared/types/change-request-driver'
import { createLogger } from '../../../logger'
import { MAX_RETRY_AFTER_MS } from '../github-api/github-api-rate-limit'
import { HTTP_STATUS, MS_PER_SECOND } from '../github-api/github-api-status'
import { sourceOrigin } from './source-api-client'
import { repoPath, type TanstackSourceDriverOptions } from './source-driver-context'

/*
 * Live events of one pull request, from Source's event stream (`GET .../events?scope=pr`,
 * `text/event-stream`). Source sends `: ok` when a stream opens and every 15 seconds, and ends
 * each stream after 60: the driver reconnects at once with `Last-Event-ID`, so no event is lost
 * in between. A stream that failed waits longer before each new try, up to a minute; one that
 * worked but ended within `HEALTHY_MS` waits a second, so a host that sends a frame and closes is
 * not asked again at network speed. A host that sends no headers within `HEADERS_MS` counts as a
 * failed try. A stream
 * Source refuses (401, 403, 404, 406), a redirect, or a credential the resolver refuses ends the
 * subscription: readers then fall back to reading on their own schedule.
 */

const logger = createLogger('tanstack-source-events')

/** Source's keep-alive comes every 15 seconds; three missed ones mean the stream is dead. */
const SILENCE_MS = 45_000
/** A stream that stayed open this long worked, however it ended. */
const HEALTHY_MS = 30_000
/** Source answers a stream's headers at once; a host that has not after this is not answering. */
const HEADERS_MS = 15_000
const FIRST_BACKOFF_MS = MS_PER_SECOND
const MAX_BACKOFF_MS = 60_000
const BACKOFF_FACTOR = 2
const HALF = 0.5
/** A line longer than this is no event of Source's: the stream is dropped. */
const MAX_LINE_CHARS = 64 * 1024
const USER_AGENT = 'OpenWaggle'
const NOT_ACCEPTABLE = 406
/** Answers that end the subscription rather than a connection. */
const REFUSED: ReadonlySet<number> = new Set([
  HTTP_STATUS.UNAUTHORIZED,
  HTTP_STATUS.FORBIDDEN,
  HTTP_STATUS.NOT_FOUND,
  NOT_ACCEPTABLE,
])

export interface SourceEventsTiming {
  /** Waits `ms`, or less when `signal` aborts. Never rejects. */
  readonly wait: (ms: number, signal: AbortSignal) => Promise<void>
  /** 0 to 1, for the jitter of a backoff. */
  readonly random: () => number
  readonly silenceMs?: number
  readonly headersMs?: number
}

/** How one connection ended. */
type Ending =
  | { readonly kind: 'stop' }
  | {
      readonly kind: 'reconnect'
      readonly healthy: boolean
      readonly retryAfterMs?: number
      /** A stream that worked but ended within `HEALTHY_MS`. */
      readonly short?: boolean
    }

type Reconnect = Extract<Ending, { readonly kind: 'reconnect' }>

const STOP: Ending = { kind: 'stop' }
const FAILED: Ending = { kind: 'reconnect', healthy: false }

function abortableWait(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(done, ms)
    function done() {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolve()
    }
    signal.addEventListener('abort', done, { once: true })
  })
}

export const REAL_TIMING: SourceEventsTiming = { wait: abortableWait, random: Math.random }

/**
 * Reads the stream a line at a time. Answers true where a frame that reports a change ends.
 * A frame with an id alone only moves the cursor, and a comment line is a keep-alive.
 */
function frameReader(cursor: { lastEventId: string | undefined }) {
  let reports = false
  return (line: string) => {
    if (line === '') {
      const ended = reports
      reports = false
      return ended
    }
    if (line.startsWith(':')) return false
    const colon = line.indexOf(':')
    const field = colon < 0 ? line : line.slice(0, colon)
    const value = colon < 0 ? '' : line.slice(colon + 1).replace(/^ /u, '')
    if (field === 'id') cursor.lastEventId = value
    if (field === 'event' || field === 'data') reports = true
    return false
  }
}

function retryAfterMs(response: Response) {
  const seconds = Number(response.headers.get('retry-after'))
  return Number.isFinite(seconds) && seconds > 0
    ? Math.min(seconds * MS_PER_SECOND, MAX_RETRY_AFTER_MS)
    : undefined
}

function safely(onChange: () => void) {
  try {
    onChange()
  } catch (error) {
    logger.warn('A TanStack Source event listener failed', {
      error: error instanceof Error ? error.name : typeof error,
    })
  }
}

/** Reads the body until it ends, goes silent, or the subscription stops. Answers its events. */
async function readBody(
  body: ReadableStream<Uint8Array>,
  connection: AbortController,
  readLine: (line: string) => boolean,
  onChange: () => void,
  silenceMs: number,
) {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  // An abort, by silence or by the subscription's end, ends the read under way.
  const cancel = () => void reader.cancel().catch(() => undefined)
  connection.signal.addEventListener('abort', cancel, { once: true })
  let silence = setTimeout(() => connection.abort(), silenceMs)
  let buffered = ''
  let events = 0
  try {
    let chunk = await reader.read()
    while (!chunk.done && !connection.signal.aborted) {
      clearTimeout(silence)
      silence = setTimeout(() => connection.abort(), silenceMs)
      buffered += decoder.decode(chunk.value, { stream: true })
      const lines = buffered.split(/\r\n|\r|\n/u)
      buffered = lines.pop() ?? ''
      if (buffered.length > MAX_LINE_CHARS) return events
      for (const line of lines) {
        if (!readLine(line)) continue
        events += 1
        safely(onChange)
      }
      chunk = await reader.read()
    }
    return events
  } finally {
    clearTimeout(silence)
    connection.signal.removeEventListener('abort', cancel)
    cancel()
  }
}

/** A failed try's wait: doubling to a minute, or longer when a 429 asked for longer. */
function backoff(failures: number, retryAfter: number | undefined, random: () => number) {
  const base = Math.min(MAX_BACKOFF_MS, FIRST_BACKOFF_MS * BACKOFF_FACTOR ** (failures - 1))
  // Half the wait, plus up to the other half at random, so clients do not retry together.
  const jittered = base * (HALF + random() * HALF)
  return Math.max(jittered, retryAfter ?? 0)
}

/** How long to wait before the next try: a backoff after failures, a second after a short stream. */
function pauseAfter(ending: Reconnect, failures: number, random: () => number) {
  if (failures > 0) return backoff(failures, ending.retryAfterMs, random)
  return ending.short === true ? FIRST_BACKOFF_MS : 0
}

/**
 * Follows one pull request's events until the returned function is called. Never throws, and
 * calls `onChange` once per frame that reports a change, plus once after a reconnect that had no
 * cursor to resume from, since events may have been missed then.
 */
export function followSourceEvents(
  options: TanstackSourceDriverOptions,
  timing: SourceEventsTiming,
  target: ChangeRequestTarget,
  onChange: () => void,
) {
  const stopped = new AbortController()
  const now = options.now ?? Date.now
  const silenceMs = timing.silenceMs ?? SILENCE_MS
  const cursor: { lastEventId: string | undefined } = { lastEventId: undefined }
  const { host } = target.repository
  const origin = sourceOrigin(host)
  let hasConnected = false

  async function connect() {
    if (origin === null) return STOP
    const credential = await options.credentialFor({
      host,
      repository: target.repository,
      operation: 'read',
    })
    if (!credential.ok || stopped.signal.aborted) return STOP
    const resumes = cursor.lastEventId !== undefined
    const connection = new AbortController()
    const stop = () => connection.abort()
    stopped.signal.addEventListener('abort', stop, { once: true })
    const openedAt = now()
    // No headers in time aborts the request, which then fails as a dropped one.
    const headers = setTimeout(stop, timing.headersMs ?? HEADERS_MS)
    try {
      const response = await options.fetch(
        `${origin}/api/v1${repoPath(target.repository)}/events?scope=pr&number=${target.number}`,
        {
          method: 'GET',
          redirect: 'manual',
          signal: connection.signal,
          headers: {
            accept: 'text/event-stream',
            'user-agent': USER_AGENT,
            authorization: `Bearer ${credential.token}`,
            ...(resumes ? { 'last-event-id': cursor.lastEventId ?? '' } : {}),
          },
        },
      )
      clearTimeout(headers)
      return await opened(response, credential.token, connection, openedAt, resumes)
    } catch {
      return FAILED
    } finally {
      clearTimeout(headers)
      connection.abort()
      stopped.signal.removeEventListener('abort', stop)
    }
  }

  async function opened(
    response: Response,
    token: string,
    connection: AbortController,
    openedAt: number,
    resumes: boolean,
  ) {
    if (response.status === HTTP_STATUS.UNAUTHORIZED) {
      try {
        options.onUnauthorized(host, token)
      } catch {
        // The resolver's failure to drop a token must not keep the subscription alive.
      }
    }
    // A redirect is not followed: the token would go with it.
    const redirected =
      response.type === 'opaqueredirect' ||
      (response.status >= HTTP_STATUS.MULTIPLE_CHOICES && response.status < HTTP_STATUS.BAD_REQUEST)
    if (REFUSED.has(response.status) || redirected) return STOP
    if (response.status === HTTP_STATUS.TOO_MANY_REQUESTS) {
      const wait = retryAfterMs(response)
      const limited: Ending = {
        kind: 'reconnect',
        healthy: false,
        ...(wait === undefined ? {} : { retryAfterMs: wait }),
      }
      return limited
    }
    if (response.status !== HTTP_STATUS.OK || response.body === null) return FAILED
    // A reconnect with nothing to resume from may have missed events.
    if (!resumes && hasConnected) safely(onChange)
    hasConnected = true
    const events = await readBody(
      response.body,
      connection,
      frameReader(cursor),
      onChange,
      silenceMs,
    )
    // An event, or a stream that ran most of Source's minute, shows the stream works.
    const short = now() - openedAt < HEALTHY_MS
    const ended: Ending = { kind: 'reconnect', healthy: events > 0 || !short, short }
    return ended
  }

  async function follow() {
    let failures = 0
    while (!stopped.signal.aborted) {
      const ending = await connect()
      if (ending.kind === 'stop' || stopped.signal.aborted) return
      failures = ending.healthy ? 0 : failures + 1
      const pause = pauseAfter(ending, failures, timing.random)
      if (pause > 0) await timing.wait(pause, stopped.signal)
    }
  }

  follow().catch((error: unknown) => {
    logger.warn('TanStack Source events stopped', {
      host,
      error: error instanceof Error ? error.name : typeof error,
    })
  })
  return () => stopped.abort()
}
