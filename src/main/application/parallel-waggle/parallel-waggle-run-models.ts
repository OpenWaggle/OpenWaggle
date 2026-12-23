/**
 * Which models a `run` sends the message to (v1.1, decision 8): the models it names, else the
 * Lineup it names (by name or id; a name that more than one Lineup carries is an error that lists
 * them), else the default Lineup of the project's scope, else a refusal that says how to name some.
 */
import type { Lineup, LineupModel } from '@shared/types/parallel-waggle'
import type {
  ParallelWaggleRunCommand,
  ParallelWaggleRunModel,
} from '@shared/types/parallel-waggle-operations'
import { DEFAULT_THINKING_LEVEL } from '@shared/types/settings'
import * as Effect from 'effect/Effect'
import { ParallelWaggleSettingsRepository } from '../../ports/parallel-waggle-settings-repository'
import { refusal } from './parallel-waggle-context'

/** What `run` answers when no models are named and no default Lineup applies. */
export const PARALLEL_WAGGLE_MODELS_REQUIRED_MESSAGE =
  'Name models with --models or --lineup, or set a default lineup'

function lineupModels(models: readonly ParallelWaggleRunModel[]) {
  return models.map(
    (entry) =>
      ({
        model: entry.model,
        thinkingLevel: entry.thinkingLevel ?? DEFAULT_THINKING_LEVEL,
        attempts: entry.attempts ?? 1,
      }) satisfies LineupModel,
  )
}

function describeLineup(lineup: Lineup) {
  return `${lineup.name} (${lineup.id})`
}

/** The Lineup a name or id picks among those visible in the scope, or why none does. */
function pickLineup(reference: string, lineups: readonly Lineup[]) {
  const byId = lineups.find((lineup) => lineup.id === reference)
  if (byId !== undefined) return { lineup: byId } as const
  const wanted = reference.trim().toLowerCase()
  const byName = lineups.filter((lineup) => lineup.name.trim().toLowerCase() === wanted)
  if (byName.length === 1 && byName[0] !== undefined) return { lineup: byName[0] } as const
  if (byName.length > 1) {
    return {
      refusal: refusal(
        'lineup-ambiguous',
        `More than one lineup is named "${reference}": ${byName.map(describeLineup).join(', ')}. Pass the id.`,
      ),
    } as const
  }
  const available =
    lineups.length === 0
      ? 'There are no lineups.'
      : `Lineups: ${lineups.map(describeLineup).join(', ')}.`
  return {
    refusal: refusal(
      'lineup-not-found',
      `No lineup is named or has the id "${reference}". ${available}`,
    ),
  } as const
}

/** The models `command` runs on, for a project (null for a Chat); a refusal when none can be told. */
export function resolveRunModels(command: ParallelWaggleRunCommand, projectPath: string | null) {
  return Effect.gen(function* () {
    if (command.models !== undefined && command.lineup !== undefined) {
      return refusal('invalid-selection', 'Name models with --models or --lineup, not both.')
    }
    if (command.models !== undefined) return { models: lineupModels(command.models) } as const
    const settings = yield* ParallelWaggleSettingsRepository
    if (command.lineup !== undefined) {
      const picked = pickLineup(command.lineup, yield* settings.listLineups(projectPath))
      return 'lineup' in picked ? ({ models: picked.lineup.models } as const) : picked.refusal
    }
    const fallback = yield* settings.getDefaultLineup(projectPath)
    if (fallback === null) {
      return refusal('models-required', PARALLEL_WAGGLE_MODELS_REQUIRED_MESSAGE)
    }
    return { models: fallback.models } as const
  })
}
