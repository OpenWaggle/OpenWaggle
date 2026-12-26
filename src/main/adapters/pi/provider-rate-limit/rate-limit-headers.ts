import { TIME_UNIT } from '@shared/constants/time'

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
