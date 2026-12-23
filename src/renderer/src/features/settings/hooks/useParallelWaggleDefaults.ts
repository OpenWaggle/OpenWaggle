import type { ParallelWaggleDefaults } from '@shared/types/parallel-waggle'
import { DEFAULT_PARALLEL_WAGGLE_DEFAULTS } from '@shared/constants/parallel-waggle'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import {
  parallelWaggleDefaultsQueryOptions,
  useSetParallelWaggleDefaultsMutation,
} from '@/queries/parallel-waggle'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'

/**
 * "Running and fusing" of the Waggle Mode page: where Attempts run and whether a Fusion starts by
 * itself. They apply to every Parallel Waggle, a message may override them, and each change is
 * saved as it is made.
 */
export function useParallelWaggleDefaults() {
  const query = useQuery(parallelWaggleDefaultsQueryOptions)
  const mutation = useSetParallelWaggleDefaultsMutation()
  const [actionError, setActionError] = useState<string | null>(null)
  const loaded = query.data
  const defaults: ParallelWaggleDefaults = loaded ?? DEFAULT_PARALLEL_WAGGLE_DEFAULTS

  async function update(patch: Partial<ParallelWaggleDefaults>) {
    if (!loaded) return
    setActionError(null)
    try {
      await mutation.mutateAsync({ ...loaded, ...patch })
    } catch (error) {
      setActionError(ipcFailureMessage(error, 'Failed to save the defaults.'))
    }
  }

  const loadError = query.error
    ? ipcFailureMessage(query.error, 'Failed to load the Parallel Waggle defaults.')
    : null

  return { defaults, loaded: loaded !== undefined, error: actionError ?? loadError, update }
}
