/**
 * The optional "How did you hear about OpenWaggle?" question of first-run onboarding. Only a
 * choice from the contract's `heard_from` list is ever sent, once, with `install.onboarding`.
 * Dependency-free and alias-free like ./contract.ts.
 */
import { USAGE_STATISTICS_HEARD_FROM, type UsageStatisticsHeardFrom } from './contract'

/** "Prefer not to say" or a skipped question: kept locally so it is not asked again, never sent. */
export const USAGE_STATISTICS_HEARD_FROM_DECLINED = 'declined'

export const USAGE_STATISTICS_HEARD_FROM_ANSWERS = [
  ...USAGE_STATISTICS_HEARD_FROM,
  USAGE_STATISTICS_HEARD_FROM_DECLINED,
] as const

export type UsageStatisticsHeardFromAnswer = (typeof USAGE_STATISTICS_HEARD_FROM_ANSWERS)[number]

/**
 * Whether the window asks the question now.
 * - `ask`: statistics are on, this Install has not sent `install.onboarding`, and it was not
 *   answered or skipped.
 * - `pending`: the Session Host has not yet settled whether this Install is new.
 * - `skip`: not now, and for `pending` to become `ask` something must change first.
 */
export type UsageStatisticsHeardFromQuestion = 'ask' | 'pending' | 'skip'

/** The value `install.onboarding` sends for an answer, or `undefined` when it sends none. */
export function usageStatisticsHeardFromToSend(answer: UsageStatisticsHeardFromAnswer | undefined) {
  if (answer === undefined || answer === USAGE_STATISTICS_HEARD_FROM_DECLINED) return undefined
  return answer satisfies UsageStatisticsHeardFrom
}
