/**
 * What a Run adds to a provider's error when the provider asked it to wait longer than OpenWaggle
 * retries after (`PROVIDER_RATE_LIMIT_WAIT_CAP_MS`, #511, #735).
 */
import { classifyErrorMessage } from '@shared/domain/error-classifier'
import { TIME_UNIT } from '@shared/constants/time'

const MS_PER_MINUTE = TIME_UNIT.SECONDS_PER_MINUTE * TIME_UNIT.MILLISECONDS_PER_SECOND
const MS_PER_HOUR = TIME_UNIT.MINUTES_PER_HOUR * MS_PER_MINUTE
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
