import type { LineupId } from '@shared/types/brand'
import type { Lineup, ParallelWaggleDefaultLineups } from '@shared/types/parallel-waggle'

/*
 * The default Lineup on the Waggle Mode page (Parallel Waggle v1.1, decision 9): the person's own
 * choice and, with a project open, the project's, which wins inside that project.
 */

/**
 * What a card says about its Lineup's place in the defaults; null when it is not one. `projectWins`
 * is whether the open project's choice names a Lineup the page lists, which is when it overrides
 * the person's own default there.
 */
export function defaultTag(
  lineupId: LineupId,
  defaults: Pick<ParallelWaggleDefaultLineups, 'ownId' | 'projectId'> & {
    readonly projectWins: boolean
  },
  projectOpen: boolean,
) {
  if (projectOpen && defaults.projectId === lineupId) return 'Project default'
  if (defaults.ownId !== lineupId) return null
  // The project's choice wins here, so the person's own default is named as theirs and as not used.
  return projectOpen && defaults.projectWins ? 'Your default (project wins)' : 'Default'
}

/**
 * What the page makes of the stored choices, given the Lineups it lists: which Lineups only the
 * project holds (the only ones its file may name), which choice names nothing (stale, so it applies
 * to no run and can be cleared) and whether the project's choice is in force. A choice is never
 * stale until `settled`: while the Lineups or the choices load, or are read again after a change.
 */
export function defaultChoices(input: {
  readonly ownId: LineupId | null
  readonly projectId: LineupId | null
  readonly ownLineups: readonly Pick<Lineup, 'id'>[]
  /** The Lineups the page lists: the person's and, with a project open, the project's. */
  readonly listedLineups: readonly Pick<Lineup, 'id'>[]
  readonly settled: boolean
}) {
  const ownLineupIds = new Set<string>(input.ownLineups.map((lineup) => lineup.id))
  const listedIds = new Set<string>(input.listedLineups.map((lineup) => lineup.id))
  const names = (id: LineupId | null) => id !== null && listedIds.has(id)
  return {
    ownId: input.ownId,
    projectId: input.projectId,
    ownLineupIds,
    projectLineupIds: new Set([...listedIds].filter((id) => !ownLineupIds.has(id))),
    ownIsStale: input.settled && input.ownId !== null && !names(input.ownId),
    projectIsStale: input.settled && input.projectId !== null && !names(input.projectId),
    // The project's choice is in force wherever it names a listed Lineup; a stale one is passed over.
    projectWins: names(input.projectId),
  }
}
