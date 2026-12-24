import type { LineupId } from '@shared/types/brand'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { usePreferencesStore } from '@/features/settings/state/preferences-store'
import { defaultLineupsQueryOptions, useSetDefaultLineupMutation } from '@/queries/default-lineups'
import { lineupsQueryOptions } from '@/queries/parallel-waggle'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'

const NONE = { ownId: null, projectId: null } as const

/**
 * Which Lineup is the default on the Waggle Mode page: the person's own and, with a project open,
 * the project's, which wins inside it while it names a Lineup the page lists. A choice is saved as it is made; the project's goes in the
 * project's `.openwaggle/waggle.json`, so the team shares it.
 */
export function useDefaultLineups() {
  const projectPath = usePreferencesStore((state) => state.settings.projectPath)
  const query = useQuery(defaultLineupsQueryOptions(projectPath))
  // The Lineups of the person's own scope: with a project open, the page lists the project's too.
  const own = useQuery(lineupsQueryOptions(null))
  // Every Lineup the page lists: the person's and, with a project open, the project's.
  const listed = useQuery(lineupsQueryOptions(projectPath))
  const mutation = useSetDefaultLineupMutation()
  const [actionError, setActionError] = useState<string | null>(null)

  async function choose(scope: 'own' | 'project', id: LineupId | null) {
    setActionError(null)
    try {
      await mutation.mutateAsync({ id, projectPath: scope === 'project' ? projectPath : null })
    } catch (error) {
      setActionError(ipcFailureMessage(error, 'Failed to change the default lineup.'))
    }
  }

  const ownLineupIds = new Set<string>((own.data ?? []).map((lineup) => lineup.id))
  const listedIds = new Set<string>((listed.data ?? []).map((lineup) => lineup.id))
  const ownId = query.data?.ownId ?? NONE.ownId
  const projectId = query.data?.projectId ?? NONE.projectId
  // Only once the Lineups and the choices are known and current: a choice is not stale while they
  // load, or while the Host's answer to a change is on its way.
  const lineupsKnown =
    own.data !== undefined &&
    listed.data !== undefined &&
    query.data !== undefined &&
    !query.isFetching &&
    !own.isFetching &&
    !listed.isFetching
  const names = (id: LineupId | null) => id !== null && listedIds.has(id)
  const loadError = query.error
    ? ipcFailureMessage(query.error, 'Failed to load the default lineup.')
    : null
  return {
    projectPath,
    ownId,
    projectId,
    ownLineupIds,
    // Saved in the project, not the person's: the only Lineups the project's file can name.
    projectLineupIds: new Set([...listedIds].filter((id) => !ownLineupIds.has(id))),
    // A stored choice that names no Lineup the page lists; it applies to nothing and can be cleared.
    ownIsStale: lineupsKnown && ownId !== null && !names(ownId),
    projectIsStale: lineupsKnown && projectId !== null && !names(projectId),
    // The project's choice is in force there: a stale one is passed over for the person's.
    projectWins: projectPath !== null && names(projectId),
    error: actionError ?? loadError,
    choose,
  }
}
