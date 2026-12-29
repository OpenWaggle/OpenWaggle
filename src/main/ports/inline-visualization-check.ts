import type { SessionId } from '@shared/types/brand'
import type {
  VisualizationCheckAppearance,
  VisualizationCheckResult,
} from '@shared/types/inline-visualization-check'
import { Context } from 'effect'
import type { Effect as EffectType } from 'effect/Effect'

export interface VisualizationCheckInput {
  readonly sessionId: SessionId
  /** Absolute path of the fragment, authorized like a transcript reference. */
  readonly sourcePath: string
  readonly title?: string
  readonly mode?: 'wide'
  readonly widths?: readonly number[]
  readonly appearances?: readonly VisualizationCheckAppearance[]
  readonly signal?: AbortSignal
}

export interface InlineVisualizationCheckShape {
  /**
   * Runs a Visualization check (ADR 0111) on the Session Host with the transcript frame's document,
   * network rules and frame rules. Never fails: a source the host cannot read or a browser that is
   * not ready is described in the result.
   */
  readonly check: (input: VisualizationCheckInput) => EffectType<VisualizationCheckResult>
  /**
   * Whether a check of this Session found this exact source content (by SHA-256) clean or
   * static-only, so the host does not check a reference the agent already checked.
   */
  readonly wasChecked: (input: {
    readonly sessionId: SessionId
    readonly sourcePath: string
    readonly sourceSha256: string
  }) => EffectType<boolean>
}

export class InlineVisualizationCheck extends Context.Service<
  InlineVisualizationCheck,
  InlineVisualizationCheckShape
>()('@openwaggle/InlineVisualizationCheck') {}
