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
 * the project's, which wins inside it. A choice is saved as it is made; the project's goes in the
 * project's `.openwaggle/waggle.json`, so the team shares it.
 */
export function useDefaultLineups() {
  const projectPath = usePreferencesStore((state) => state.settings.projectPath)
  const query = useQuery(defaultLineupsQueryOptions(projectPath))
  // The Lineups of the person's own scope: with a project open, the page lists the project's too.
  const own = useQuery(lineupsQueryOptions(null))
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

  const loadError = query.error
    ? ipcFailureMessage(query.error, 'Failed to load the default lineup.')
    : null
  return {
    projectPath,
    ownId: query.data?.ownId ?? NONE.ownId,
    projectId: query.data?.projectId ?? NONE.projectId,
    ownLineupIds: new Set<string>((own.data ?? []).map((lineup) => lineup.id)),
    error: actionError ?? loadError,
    choose,
  }
}
