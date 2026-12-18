/**
 * The usage-limit pause (ADR 0091, CONTEXT.md: Usage-limit pause): a Run a provider's usage limit
 * or exhausted credits stopped waits for the person instead of failing. These are the rules every
 * side shares: which limits pause, when the provider says the limit resets, which models the
 * person may pick to continue on, and how the grouped notice reads.
 */
import type { AgentErrorCode } from '../types/errors'
import { parseModelRef } from '../types/llm'

/** The limits that pause a Run. A rate limit is retried by Pi and never pauses. */
export const USAGE_LIMIT_PAUSE_LIMITS = ['usage-limit-reached', 'insufficient-credits'] as const

export type UsageLimitPauseLimit = (typeof USAGE_LIMIT_PAUSE_LIMITS)[number]

export function isUsageLimitPauseLimit(code: AgentErrorCode): code is UsageLimitPauseLimit {
  return code === 'usage-limit-reached' || code === 'insufficient-credits'
}

const SECOND_MS = 1_000
const MINUTE_MS = 60 * SECOND_MS
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS

const UNIT_MS: readonly (readonly [RegExp, number])[] = [
  [/^d(?:ays?)?$/, DAY_MS],
  [/^h(?:rs?|ours?)?$/, HOUR_MS],
  [/^m(?:ins?|inutes?)?$/, MINUTE_MS],
  [/^s(?:ecs?|econds?)?$/, SECOND_MS],
]

/** One `<number> <unit>` part of a duration: `33 min`, `3d`, `2 hours`. */
const DURATION_PART = /(\d+(?:\.\d+)?)\s*([a-z]+)/g

/**
 * Where a provider names a relative reset: Codex's "Try again in ~33 min.", Google AI Ultra's
 * "(resets in 3d 2h)". The duration runs to the first character that is no part of one.
 */
const RESET_PHRASE =
  /(?:try again|resets?|retry)\s+in\s+~?\s*((?:\d+(?:\.\d+)?\s*[a-z]+[\s,]*(?:and\s+)?)+)/

function unitMs(unit: string) {
  return UNIT_MS.find(([pattern]) => pattern.test(unit))?.[1]
}

function durationMs(text: string) {
  let total = 0
  for (const [, amount, unit] of text.matchAll(DURATION_PART)) {
    const scale = unit === undefined ? undefined : unitMs(unit)
    if (scale === undefined || amount === undefined) return undefined
    total += Number(amount) * scale
  }
  return total > 0 ? total : undefined
}

/**
 * When the provider says its limit resets, as epoch milliseconds counted from `at` (when the error
 * arrived), or undefined when its text names no reset time OpenWaggle can read. Only a relative
 * time counts: "It resets on Monday" names no hour, so the pause then offers no Wait for reset.
 */
export function providerLimitResetAt(text: string, at: number) {
  const phrase = RESET_PHRASE.exec(text.toLowerCase())?.[1]
  if (phrase === undefined) return undefined
  const ms = durationMs(phrase)
  return ms === undefined ? undefined : at + ms
}

/**
 * The models the person may pick to continue a paused Run on: their enabled models that Pi reports
 * available, of a provider the Session's project allows (ADR 0071), and never one of the provider
 * whose limit paused it. In the person's own order; nothing is preselected or suggested.
 */
export function usageLimitModelChoices(input: {
  readonly enabledModels: readonly string[]
  readonly isAvailable: (modelRef: string) => boolean
  readonly allowsProvider: (provider: string) => boolean
  readonly limitedProvider: string
}) {
  const choices = new Set<string>()
  for (const entry of input.enabledModels) {
    const modelRef = entry.trim()
    const provider = parseModelRef(modelRef)?.provider
    if (
      provider === undefined ||
      provider === input.limitedProvider ||
      choices.has(modelRef) ||
      !input.allowsProvider(provider) ||
      !input.isAvailable(modelRef)
    ) {
      continue
    }
    choices.add(modelRef)
  }
  return [...choices]
}

/** "OpenAI limit reached" or "OpenAI credits ran out". */
export function usageLimitHeadline(input: {
  readonly limit: UsageLimitPauseLimit
  readonly providerName: string
}) {
  return input.limit === 'insufficient-credits'
    ? `${input.providerName} credits ran out`
    : `${input.providerName} limit reached`
}

/**
 * When a limit resets, in the reader's clock: "14:32" today, "Mon 14:32" on a later day.
 */
export function formatUsageLimitReset(at: number, now: number) {
  const reset = new Date(at)
  const time = reset.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  if (reset.toDateString() === new Date(now).toDateString()) return time
  return `${reset.toLocaleDateString([], { weekday: 'short' })} ${time}`
}

/**
 * The grouped notice for one provider's limit, in two parts: "OpenAI limit reached, resets 14:32"
 * and "3 Sessions waiting". `text` joins them: "OpenAI limit reached, resets 14:32: 3 Sessions
 * waiting".
 */
export function usageLimitNotice(input: {
  readonly limit: UsageLimitPauseLimit
  readonly providerName: string
  readonly resetsAt?: number
  readonly waitingSessions: number
  readonly now: number
}) {
  const resets =
    input.resetsAt === undefined
      ? ''
      : `, resets ${formatUsageLimitReset(input.resetsAt, input.now)}`
  const headline = `${usageLimitHeadline(input)}${resets}`
  const waiting =
    input.waitingSessions === 1 ? '1 Session waiting' : `${input.waitingSessions} Sessions waiting`
  return { headline, waiting, text: `${headline}: ${waiting}` }
}
