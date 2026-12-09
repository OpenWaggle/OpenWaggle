import type {
  UsageStatisticsHeardFromAnswer,
  UsageStatisticsHeardFromQuestion,
} from '@shared/usage-statistics/heard-from'
import { Context, type Effect } from 'effect'

/**
 * The optional onboarding question "How did you hear about OpenWaggle?" (ADR 0044). Only the
 * desktop window asks it; the Session Host sends the saved answer with `install.onboarding`.
 */
export interface UsageStatisticsHeardFromShape {
  /** Whether to ask now. Never fails. */
  readonly question: () => Effect.Effect<UsageStatisticsHeardFromQuestion>
  /** Saves the answer while statistics are on; does nothing otherwise. Never fails. */
  readonly answer: (answer: UsageStatisticsHeardFromAnswer) => Effect.Effect<void>
}

/** Optional collaborator: a runtime without it never asks the question. */
export class UsageStatisticsHeardFrom extends Context.Service<
  UsageStatisticsHeardFrom,
  UsageStatisticsHeardFromShape
>()('@openwaggle/UsageStatisticsHeardFrom') {}
