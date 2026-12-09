/**
 * When the window asks the optional "How did you hear about OpenWaggle?" question. It is asked
 * only of an Install whose `install.onboarding` has not been sent, so the answer can still go out
 * with it, and never of an Install that predates statistics.
 */
import type {
  UsageStatisticsHeardFromAnswer,
  UsageStatisticsHeardFromQuestion,
} from '@shared/usage-statistics/heard-from'
import type { UsageStatisticsInstallState } from './usage-statistics-host-state'

export function usageStatisticsHeardFromQuestion(input: {
  readonly enabled: boolean
  /** The Session Host's Install markers, as last saved. */
  readonly install: UsageStatisticsInstallState
  readonly answer: UsageStatisticsHeardFromAnswer | undefined
}) {
  const { enabled, install, answer } = input
  if (!enabled || answer !== undefined || install.onboardingReported) return 'skip' as const
  // Until the Host has read the local evidence of earlier use, an upgraded Install looks new.
  return (install.evidenceChecked ? 'ask' : 'pending') satisfies UsageStatisticsHeardFromQuestion
}
