/**
 * What a provider's 429 asks for, read from its headers, and the sentence that tells the person when
 * the wait is over the cap.
 */
import { TIME_UNIT } from '@shared/constants/time'
import { classifyErrorMessage } from '@shared/domain/error-classifier'

/** The HTTP status of a provider rate limit. */
const TOO_MANY_REQUESTS = 429

const CAP_MINUTES = 15

/**
 * The longest provider wait OpenWaggle retries after, shared with the connection's other Runs. A
 * longer wait is not a short throttle: it is a Provider usage limit, which pauses a classic Run for
 * the person (ADR 0092) and fails any other Run with the usage-limit card (#511, #735).
 */
export const PROVIDER_RATE_LIMIT_WAIT_CAP_MS =
  CAP_MINUTES * TIME_UNIT.SECONDS_PER_MINUTE * TIME_UNIT.MILLISECONDS_PER_SECOND

/**
 * A provider's reset headers for each limit it counts, with the header saying how much of that
 * limit is left. A reset names when that limit refills, so it is the wait only for a limit with
 * nothing left: Anthropic and OpenAI send every reset on every response.
 */
const RESET_HEADERS = [
  // Anthropic: an RFC 3339 time.
  ['anthropic-ratelimit-requests-reset', 'anthropic-ratelimit-requests-remaining'],
  ['anthropic-ratelimit-tokens-reset', 'anthropic-ratelimit-tokens-remaining'],
  ['anthropic-ratelimit-input-tokens-reset', 'anthropic-ratelimit-input-tokens-remaining'],
  ['anthropic-ratelimit-output-tokens-reset', 'anthropic-ratelimit-output-tokens-remaining'],
  // OpenAI and the providers that copy its headers (Groq): a duration such as `6m0s` or `20ms`.
  ['x-ratelimit-reset-requests', 'x-ratelimit-remaining-requests'],
  ['x-ratelimit-reset-tokens', 'x-ratelimit-remaining-tokens'],
] as const

const SECONDS = /^\d+(?:\.\d+)?$/u
/** OpenAI's reset duration: hours, minutes, seconds and milliseconds, each optional. */
const DURATION =
  /^(?:(?<hours>\d+(?:\.\d+)?)h)?(?:(?<minutes>\d+(?:\.\d+)?)m(?!s))?(?:(?<seconds>\d+(?:\.\d+)?)s)?(?:(?<milliseconds>\d+(?:\.\d+)?)ms)?$/u

const MS_PER_SECOND = TIME_UNIT.MILLISECONDS_PER_SECOND
const MS_PER_MINUTE = TIME_UNIT.SECONDS_PER_MINUTE * MS_PER_SECOND
const MS_PER_HOUR = TIME_UNIT.MINUTES_PER_HOUR * MS_PER_MINUTE
const DAYS_PER_YEAR = 365
/**
 * The longest wait read from a header. No provider means more; a larger value (`Retry-After:
 * 1e20` written out) would put the reset time past the last date JavaScript can show.
 */
const LONGEST_WAIT_MS = DAYS_PER_YEAR * TIME_UNIT.HOURS_PER_DAY * MS_PER_HOUR

function lowercaseHeaders(headers: Readonly<Record<string, string>>) {
  return new Map(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value.trim()]))
}

function nonNegative(milliseconds: number) {
  return Number.isFinite(milliseconds)
    ? Math.min(LONGEST_WAIT_MS, Math.max(0, Math.ceil(milliseconds)))
    : undefined
}

/** `Retry-After`: delay seconds or an HTTP date (RFC 9110 §10.2.3). */
function retryAfterMs(value: string, now: number) {
  if (SECONDS.test(value)) return nonNegative(Number(value) * MS_PER_SECOND)
  const at = Date.parse(value)
  return Number.isNaN(at) ? undefined : nonNegative(at - now)
}

function durationMs(value: string) {
  if (SECONDS.test(value)) return Number(value) * MS_PER_SECOND
  const parts = DURATION.exec(value)?.groups
  if (!parts || value === '') return undefined
  const part = (name: string) => Number(parts[name] ?? 0)
  return (
    part('hours') * MS_PER_HOUR +
    part('minutes') * MS_PER_MINUTE +
    part('seconds') * MS_PER_SECOND +
    part('milliseconds')
  )
}

/** A reset header's value: an RFC 3339 time, or a duration from now. */
function resetMs(value: string, now: number) {
  const duration = durationMs(value)
  if (duration !== undefined) return nonNegative(duration)
  const at = Date.parse(value)
  return Number.isNaN(at) ? undefined : nonNegative(at - now)
}

/** The latest reset of the limits the provider says are used up. */
function exhaustedLimitResetMs(headers: ReadonlyMap<string, string>, now: number) {
  const waits = RESET_HEADERS.flatMap(([resetHeader, remainingHeader]) => {
    const reset = headers.get(resetHeader)
    if (reset === undefined || headers.get(remainingHeader) !== '0') return []
    const wait = resetMs(reset, now)
    return wait === undefined ? [] : [wait]
  })
  return waits.length > 0 ? Math.max(...waits) : undefined
}

/**
 * How long a provider asked OpenWaggle to wait after a rate limit, in milliseconds, or
 * `undefined` when the response is no rate limit or names no wait. `retry-after-ms` comes first,
 * then `Retry-After`, then the reset of a limit the provider reports as used up.
 */
export function providerRateLimitWaitMs(response: {
  readonly status: number
  readonly headers: Readonly<Record<string, string>>
  readonly now: number
}) {
  if (response.status !== TOO_MANY_REQUESTS) return undefined
  const headers = lowercaseHeaders(response.headers)
  const milliseconds = headers.get('retry-after-ms')
  if (milliseconds !== undefined && SECONDS.test(milliseconds)) {
    return nonNegative(Number(milliseconds))
  }
  const retryAfter = headers.get('retry-after')
  const fromRetryAfter =
    retryAfter === undefined ? undefined : retryAfterMs(retryAfter, response.now)
  return fromRetryAfter ?? exhaustedLimitResetMs(headers, response.now)
}

// ─── The log ───

/*
 * What a provider's 429 puts in the Host log (#735): the provider, the model and its rate-limit
 * headers, so a report shows which header a wait came from. Only headers named on the allowlist
 * ever reach the log: a response can carry cookies, and a proxy or gateway may echo credentials.
 */

/** Headers logged by their exact name, lowercased. */
const LOGGED_HEADER_NAMES: ReadonlySet<string> = new Set(['retry-after', 'retry-after-ms'])

/** Headers logged by the start of their name, lowercased: Anthropic's and OpenAI's limits. */
const LOGGED_HEADER_PREFIXES = ['anthropic-ratelimit-', 'x-ratelimit-'] as const

/** Anthropic sends about twenty rate-limit headers; anything past this is not a limit. */
const MAX_LOGGED_HEADERS = 40
/** A reset time or a count is short; a longer value is cut, so no header fills the log. */
const MAX_LOGGED_VALUE_LENGTH = 120
/** No limit's header name is longer; a longer one is left out rather than logged cut. */
const MAX_LOGGED_NAME_LENGTH = 80
const CUT_MARK = '…'

function isLoggedHeader(name: string) {
  return (
    name.length <= MAX_LOGGED_NAME_LENGTH &&
    (LOGGED_HEADER_NAMES.has(name) ||
      LOGGED_HEADER_PREFIXES.some((prefix) => name.startsWith(prefix)))
  )
}

function boundedValue(value: string) {
  const trimmed = value.trim()
  return trimmed.length <= MAX_LOGGED_VALUE_LENGTH
    ? trimmed
    : `${trimmed.slice(0, MAX_LOGGED_VALUE_LENGTH)}${CUT_MARK}`
}

/**
 * The response headers that may be logged, by lowercased name in name order: `retry-after`,
 * `retry-after-ms`, `anthropic-ratelimit-*` and `x-ratelimit-*`, each value cut to a bounded
 * length, at most `MAX_LOGGED_HEADERS` of them. Nothing else, whatever its name or value.
 */
export function loggedRateLimitHeaders(headers: Readonly<Record<string, string>>) {
  const logged = Object.entries(headers)
    .map(([name, value]) => [name.toLowerCase(), value] as const)
    .filter(([name]) => isLoggedHeader(name))
    .toSorted(([first], [second]) => first.localeCompare(second))
    .slice(0, MAX_LOGGED_HEADERS)
  return Object.fromEntries(logged.map(([name, value]) => [name, boundedValue(value)]))
}

/** The data of the warn line a 429 logs. */
export function rateLimitResponseLogData(input: {
  readonly provider: string
  readonly model: string
  readonly headers: Readonly<Record<string, string>>
}) {
  return {
    provider: input.provider,
    model: input.model,
    headers: loggedRateLimitHeaders(input.headers),
  }
}

/** Up to this wait, the reset reads in minutes; beyond it, in hours. */
const RESET_IN_MINUTES_UP_TO_MS = 2 * MS_PER_HOUR

function waitText(waitMs: number) {
  return waitMs <= RESET_IN_MINUTES_UP_TO_MS
    ? `~${String(Math.ceil(waitMs / MS_PER_MINUTE))} min`
    : `~${String(Math.ceil(waitMs / MS_PER_HOUR))} h`
}

export interface ProviderWaitSentenceInput {
  /** The provider's error, which decides the sentence. */
  readonly errorMessage: string
  readonly providerName: string
  readonly waitMs: number
  /** When the wait ends, as the person reads it (`formatUsageLimitReset`). */
  readonly resetTime: string
}

/**
 * The sentence added to the error of a reply whose wait is over the cap.
 *
 * A rate limit (`classifyErrorMessage` reads `rate-limited`) that long is a Provider usage limit:
 * "Anthropic usage limit reached: resets in ~65 h (Fri 12:59)." makes the shared classifier read
 * `usage-limit-reached`, so a classic Run pauses for the person (ADR 0092) and any other Run fails
 * with the usage-limit card, and `providerLimitResetAt` reads "resets in ~65 h" as its reset.
 *
 * Any other error keeps its class: credits stay credits. Its sentence names no limit, no money and
 * no HTTP status, and its wait is a clock time only ("until Fri 12:59"), so no rule of the
 * classifier reads a different class in it.
 */
export function providerWaitSentence(input: ProviderWaitSentenceInput) {
  if (classifyErrorMessage(input.errorMessage).code === 'rate-limited') {
    return `${input.providerName} usage limit reached: resets in ${waitText(input.waitMs)} (${input.resetTime}).`
  }
  return `${input.providerName} asked to wait until ${input.resetTime} before the next request.`
}

/** Whether an error carries either sentence above: its provider asked for a wait over the cap. */
export function hasProviderWaitSentence(errorMessage: string) {
  return /usage limit reached: resets in ~\d+ (?:min|h) \(|asked to wait until .+ before the next request\./u.test(
    errorMessage,
  )
}

/** The provider's error with the sentence on its own line. */
export function withProviderWaitSentence(input: ProviderWaitSentenceInput) {
  const sentence = providerWaitSentence(input)
  return input.errorMessage ? `${input.errorMessage}\n${sentence}` : sentence
}
