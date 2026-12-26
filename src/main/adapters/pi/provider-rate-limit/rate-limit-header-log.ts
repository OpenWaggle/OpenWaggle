/**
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
