import type { LineupId } from '@shared/types/brand'
import type { ParallelWaggleDefaultLineups } from '@shared/types/parallel-waggle'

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
