/**
 * ParallelWaggleSettingsRepository port: where Lineups and the Waggle Mode page's Parallel Waggle
 * defaults are kept (ADR 0100), next to the Waggle preset storage.
 */
import type { LineupId } from '@shared/types/brand'
import type { Lineup, LineupInput, ParallelWaggleDefaults } from '@shared/types/parallel-waggle'
import { Context, type Effect } from 'effect'

export interface ParallelWaggleSettingsRepositoryShape {
  /** The user's Lineups and, with a project path, the project's; a project's wins on one id. */
  readonly listLineups: (projectPath?: string | null) => Effect.Effect<readonly Lineup[]>
  /** Saves into the project's file when a project path is given. No `id` makes a new Lineup. */
  readonly saveLineup: (lineup: LineupInput, projectPath?: string | null) => Effect.Effect<Lineup>
  readonly deleteLineup: (id: LineupId, projectPath?: string | null) => Effect.Effect<void>
  readonly getDefaults: () => Effect.Effect<ParallelWaggleDefaults>
  readonly setDefaults: (defaults: ParallelWaggleDefaults) => Effect.Effect<ParallelWaggleDefaults>
}

export class ParallelWaggleSettingsRepository extends Context.Service<
  ParallelWaggleSettingsRepository,
  ParallelWaggleSettingsRepositoryShape
>()('@openwaggle/ParallelWaggleSettingsRepository') {}
