import { match } from '@openwaggle/ts-match'
import type { GithubApiFailure } from '../github-api/github-api-failure'
import { redactGithubApiText } from '../github-api/github-api-failure'
import type { GithubHttpAnswer } from '../github-api/github-api-http'
import { cappedRetryAt, retryAtFromRetryAfter } from '../github-api/github-api-rate-limit'
import { parseJsonBody } from '../github-api/github-api-response'
import { HTTP_STATUS, MS_PER_SECOND } from '../github-api/github-api-status'

/*
 * How a TanStack Source call fails, before the driver adds which credential it used. Source's own
 * text comes from the `error` (or `message`) field of its JSON answer; it is redacted and cut,
 * and the token never reaches a message.
 */

export type SourceApiFailureKind =
  | 'unauthenticated'
  | 'forbidden'
  | 'not-found'
  /** 409: a head that moved, a conflict, or a resource that changed since it was read. */
  | 'conflict'
  /** 400, 405, 422 and any other refusal of a request Source understood. */
  | 'rejected'
  | 'rate-limited'
  | 'server'
  | 'network'
  | 'timeout'
  | 'aborted'
  | 'invalid-response'

export interface SourceApiFailure {
  readonly kind: SourceApiFailureKind
  readonly host: string
  /** The HTTP status, or null when no answer came. */
  readonly status: number | null
  /** A sentence with no token in it. */
  readonly message: string
  /** Source's own words, redacted and cut, or null. */
  readonly sourceSaid: string | null
  /** Epoch milliseconds after which a rate-limited call may go again, when known. */
  readonly retryAt: number | null
}

const MAX_SOURCE_TEXT = 400
export const HTTP_CONFLICT = 409
const SECONDS_PER_MINUTE = 60
/**
 * Source's text ends a sentence already, closing quotes and brackets after its mark included; one
 * that does not gets a full stop before ours.
 */
const SENTENCE_END = /[.!?…]["')\]]*$/u
/** Endings a full stop would harm: a colon or semicolon, or an address it would join. */
const NO_FULL_STOP = /(?:[:;]|\bhttps?:\/\/\S+)$/u
/** "Try again in 30 seconds." or "in 2 minutes", Source's words on a 429. */
const TRY_AGAIN = /try again in (?<amount>\d+) (?<unit>second|minute)s?/iu

function failure(value: SourceApiFailure) {
  return value
}

function stringField(value: unknown, field: string) {
  if (typeof value !== 'object' || value === null || !(field in value)) return null
  const entry: unknown = Reflect.get(value, field)
  return typeof entry === 'string' && entry.trim() !== '' ? entry : null
}

/** Source's text in an error answer, redacted and cut to one line, or null. */
export function sourceErrorText(body: string, token: string) {
  const parsed = parseJsonBody(body)
  if (!parsed.ok) return null
  const text = stringField(parsed.value, 'error') ?? stringField(parsed.value, 'message')
  if (text === null) return null
  const line = redactGithubApiText(text.replace(/\s+/gu, ' ').trim(), token)
  return line.length > MAX_SOURCE_TEXT ? `${line.slice(0, MAX_SOURCE_TEXT)}…` : line
}

function said(text: string | null) {
  if (text === null) {
    return ''
  }
  const ended = SENTENCE_END.test(text) || NO_FULL_STOP.test(text)
  return ` Source said: ${ended ? text : `${text}.`}`
}

/** The wait a 429 names, an hour at most: `retry-after`, else the seconds or minutes in Source's text. */
function retryAtOf(answer: GithubHttpAnswer, text: string | null, now: number) {
  const header = retryAtFromRetryAfter(answer.headers.get('retry-after'), now)
  if (header !== null) return header
  const named = text === null ? null : TRY_AGAIN.exec(text)
  if (named === null) return null
  const amount = Number(named.groups?.amount)
  const seconds =
    named.groups?.unit?.toLowerCase() === 'minute' ? amount * SECONDS_PER_MINUTE : amount
  return cappedRetryAt(now + seconds * MS_PER_SECOND, now)
}

function kindOfStatus(status: number) {
  if (status >= HTTP_STATUS.SERVER_ERROR) return 'server'
  return match(status)
    .returnType<SourceApiFailureKind>()
    .with(HTTP_STATUS.UNAUTHORIZED, () => 'unauthenticated')
    .with(HTTP_STATUS.FORBIDDEN, () => 'forbidden')
    .with(HTTP_STATUS.NOT_FOUND, () => 'not-found')
    .with(HTTP_CONFLICT, () => 'conflict')
    .with(HTTP_STATUS.TOO_MANY_REQUESTS, () => 'rate-limited')
    .otherwise(() => 'rejected')
}

function statusMessage(
  kind: SourceApiFailureKind,
  host: string,
  status: number,
  text: string | null,
) {
  return match(kind)
    .with(
      'unauthenticated',
      () =>
        `TanStack Source at ${host} did not accept the token: it is unknown, revoked or expired.`,
    )
    .with(
      'forbidden',
      () => `TanStack Source at ${host} refused the request (HTTP 403).${said(text)}`,
    )
    .with(
      'not-found',
      () =>
        `TanStack Source at ${host} could not find it, or the account cannot see it.${said(text)}`,
    )
    .with(
      'rate-limited',
      () => `TanStack Source at ${host} asked OpenWaggle to slow down.${said(text)}`,
    )
    .with(
      'server',
      () =>
        `TanStack Source at ${host} answered with a server error (HTTP ${status}). Try again later.`,
    )
    .otherwise(
      () => `TanStack Source at ${host} refused the request (HTTP ${status}).${said(text)}`,
    )
}

/** The failure for a non-2xx answer. */
export function sourceFailureFromStatus(
  auth: { readonly host: string; readonly token: string },
  answer: GithubHttpAnswer,
  now: number,
) {
  const text = sourceErrorText(answer.body, auth.token)
  const kind = kindOfStatus(answer.status)
  const retryAt = kind === 'rate-limited' ? retryAtOf(answer, text, now) : null
  return failure({
    kind,
    host: auth.host,
    status: answer.status,
    message: statusMessage(kind, auth.host, answer.status, text),
    sourceSaid: text,
    retryAt,
  })
}

/** A transport failure of the shared HTTP layer, in Source's words. */
export function sourceTransportFailure(host: string, sent: GithubApiFailure) {
  const base = { host, status: null, sourceSaid: null, retryAt: null }
  return match(sent.kind)
    .with('timeout', () =>
      failure({
        ...base,
        kind: 'timeout',
        message: `TanStack Source at ${host} did not answer in time.`,
      }),
    )
    .with('aborted', () =>
      failure({
        ...base,
        kind: 'aborted',
        message: `The request to TanStack Source at ${host} was cancelled.`,
      }),
    )
    .with('invalid-response', () =>
      failure({
        ...base,
        kind: 'invalid-response',
        message: `TanStack Source at ${host} sent an answer OpenWaggle could not follow.`,
      }),
    )
    .otherwise(() =>
      failure({ ...base, kind: 'network', message: `Could not reach TanStack Source at ${host}.` }),
    )
}

/** A 2xx answer whose body is not what the route documents. */
export function unreadableFailure(host: string, status: number) {
  return failure({
    kind: 'invalid-response',
    host,
    status,
    message: `TanStack Source at ${host} sent an answer OpenWaggle could not read.`,
    sourceSaid: null,
    retryAt: null,
  })
}

/** A request held back because Source asked this token to wait. */
export function waitingFailure(host: string, until: number) {
  return failure({
    kind: 'rate-limited',
    host,
    status: null,
    message: `TanStack Source at ${host} asked OpenWaggle to wait until ${new Date(until).toISOString()}, so it sent nothing.`,
    sourceSaid: null,
    retryAt: until,
  })
}

export function unsentFailure(host: string, reason: string) {
  return failure({
    kind: 'rejected',
    host,
    status: null,
    message: `OpenWaggle did not send the request to ${host}: ${reason}`,
    sourceSaid: null,
    retryAt: null,
  })
}
