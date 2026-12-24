/**
 * ParallelWaggleSettingsRepository port: where Lineups, the default Lineup and the Waggle Mode
 * page's Parallel Waggle defaults are kept (ADR 0100): the `parallel` section of `waggle.json`,
 * next to the Sequential presets (ADR 0103).
 */
import type { LineupId } from '@shared/types/brand'
import type {
  Lineup,
  LineupInput,
  ParallelWaggleDefaultLineups,
  ParallelWaggleDefaults,
} from '@shared/types/parallel-waggle'
import { Context, type Effect } from 'effect'

export interface ParallelWaggleSettingsRepositoryShape {
  /**
   * The user's Lineups and, with a project path, the project's; a project's wins on one id, and
   * `.openwaggle` over Pi's `.pi` file (ADR 0103).
   */
  readonly listLineups: (projectPath?: string | null) => Effect.Effect<readonly Lineup[]>
  /** Saves into the project's `.openwaggle/waggle.json` when a project path is given. No `id` makes a new Lineup. */
  readonly saveLineup: (lineup: LineupInput, projectPath?: string | null) => Effect.Effect<Lineup>
  /** Also takes away a default (the user's or the project's) that named the deleted Lineup, where it is stored. */
  readonly deleteLineup: (id: LineupId, projectPath?: string | null) => Effect.Effect<void>
  readonly getDefaults: () => Effect.Effect<ParallelWaggleDefaults>
  readonly setDefaults: (defaults: ParallelWaggleDefaults) => Effect.Effect<ParallelWaggleDefaults>
  /**
   * The default Lineup in a scope: the project's own choice when it names a Lineup the scope can
   * list, else the user's under the same rule; none otherwise. A choice that names nothing is
   * passed over, so a stale project default does not shadow the user's.
   */
  readonly getDefaultLineup: (projectPath?: string | null) => Effect.Effect<Lineup | null>
  /**
   * What the Waggle Mode page shows of the default: the person's own choice, the project's when a
   * path is given, and the Lineup a run resolves to in that scope.
   */
  readonly getDefaultLineups: (
    projectPath?: string | null,
  ) => Effect.Effect<ParallelWaggleDefaultLineups>
  /**
   * Chooses the scope's default Lineup, in the project's file when a project path is given;
   * `null` clears it (a project then follows the user's). Only a Lineup that scope's own files
   * list can be chosen (never a user's Lineup for the project's file); another is refused.
   */
  readonly setDefaultLineup: (
    id: LineupId | null,
    projectPath?: string | null,
  ) => Effect.Effect<void>
}

export class ParallelWaggleSettingsRepository extends Context.Service<
  ParallelWaggleSettingsRepository,
  ParallelWaggleSettingsRepositoryShape
>()('@openwaggle/ParallelWaggleSettingsRepository') {}
