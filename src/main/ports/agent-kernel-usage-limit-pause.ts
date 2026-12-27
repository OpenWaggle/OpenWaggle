/**
 * What a Run's Agent harness gets for the usage-limit pause (ADR 0092), harness-neutral: whether a
 * failed response pauses the Run, the person's decision, and the end of a Run they stopped.
 */
import type { SupportedModelId } from '@shared/types/llm'
import type { ThinkingLevel } from '@shared/types/settings'

/**
 * `continue`: retry the failed step on the model (and optional thinking level) the person picked,
 * which are already persisted on the Session. `retry`: the limit's reset time came, or the person
 * chose Try again now (#735); retry the step on the Run's own model. `stop`: the person stopped the
 * Run, which ends on the limit's error. `cancelled`: the Run was stopped or its deadline passed
 * while it waited; it ends as stopped Runs do.
 */
export type UsageLimitPauseDecision =
  | {
      readonly kind: 'continue'
      readonly model: SupportedModelId
      readonly thinkingLevel?: ThinkingLevel
    }
  | { readonly kind: 'retry' }
  | { readonly kind: 'stop' }
  | { readonly kind: 'cancelled' }

export interface UsageLimitPauseFailure {
  /** The failed response's error, as the provider gave it. */
  readonly errorMessage: string
  /** The `provider/model` reference that answered with it. */
  readonly model: string
  /** When the failed response arrived, which a relative reset time counts from. */
  readonly failedAt: number
  /**
   * The exact reset the provider's headers named for this failed response (#735), in epoch
   * milliseconds, when the harness read one. It wins over a reset read from the error's words,
   * which are rounded ("~65 h"); a provider that names its reset only in words has none.
   */
  readonly resetsAt?: number
}

export interface AgentKernelUsageLimitPause {
  /** Whether a failed response pauses the Run: a usage limit or exhausted credits, never a rate limit. */
  readonly pauses: (errorMessage: string) => boolean
  /** Asks the person and waits for them, and for the reset when they chose it. Never rejects. */
  readonly decide: (failure: UsageLimitPauseFailure) => Promise<UsageLimitPauseDecision>
  /**
   * The Run ends on the limit after all. Its failed attempt ended as one the Run goes on from, so
   * this tells the transcript the Run ended on the error, as a failed Run's last attempt does.
   */
  readonly endRun: (errorMessage: string) => void
}
