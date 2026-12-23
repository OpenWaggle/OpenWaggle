/**
 * ParallelWaggleAdmission port: what must hold before a group makes Sessions, so a refusal comes
 * before the first one exists (ADR 0100). The Session lifecycle checks each model again as it
 * launches; this lets the whole fan-out fail as one.
 */
import type { SupportedModelId } from '@shared/types/brand'
import { Context, type Effect } from 'effect'

export type ParallelWaggleModelCheck =
  | { readonly status: 'ok'; readonly contextWindow: number }
  | {
      readonly status: 'refused'
      readonly code: 'model-unavailable' | 'model-provider-restricted'
      readonly message: string
    }

export interface ParallelWaggleAdmissionShape {
  /** Whether `projectPath` is an existing folder the Host may work in. */
  readonly projectAvailable: (projectPath: string) => Effect.Effect<boolean>
  /**
   * The model's context window when `model` is in the catalog, is not the virtual Auto model, and
   * the project's provider restrictions allow it (ADR 0071). `projectPath` null is a Chat.
   */
  readonly checkModel: (input: {
    readonly model: SupportedModelId
    readonly projectPath: string | null
  }) => Effect.Effect<ParallelWaggleModelCheck>
}

export class ParallelWaggleAdmission extends Context.Service<
  ParallelWaggleAdmission,
  ParallelWaggleAdmissionShape
>()('@openwaggle/ParallelWaggleAdmission') {}
