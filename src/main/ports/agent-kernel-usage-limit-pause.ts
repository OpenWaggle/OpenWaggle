/**
 * What a Run's Agent harness gets for the usage-limit pause (ADR 0092), harness-neutral: whether a
 * failed response pauses the Run, the person's decision, and the end of a Run they stopped.
 */
import type { SupportedModelId } from '@shared/types/llm'

/**
 * `continue`: retry the failed step on the model the person picked, which is already the
 * Session's model. `retry`: the limit's reset time came; retry the step on the Run's own model.
 * `stop`: the person stopped the Run, which ends on the limit's error. `cancelled`: the Run was
 * stopped or its deadline passed while it waited; it ends as stopped Runs do.
 */
export type UsageLimitPauseDecision =
  | { readonly kind: 'continue'; readonly model: SupportedModelId }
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
