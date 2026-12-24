import type { LineupId } from '@shared/types/brand'
import type { Lineup, LineupInput, ParallelWaggleDefaults } from '@shared/types/parallel-waggle'
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/shared/lib/ipc'
import { ALL_DEFAULT_LINEUPS } from './default-lineups'
import { queryKeys } from './query-keys'

export function lineupsQueryOptions(projectPath: string | null) {
  return queryOptions({
    queryKey: queryKeys.lineups(projectPath),
    queryFn: () => api.listLineups(projectPath),
  })
}

/** Puts a saved Lineup in the cached list, replacing the one with its id, so the page shows it at once. */
function withLineup(lineups: readonly Lineup[] | undefined, saved: Lineup) {
  const list = lineups ?? []
  return list.some((lineup) => lineup.id === saved.id)
    ? list.map((lineup) => (lineup.id === saved.id ? saved : lineup))
    : [...list, saved]
}

export function useSaveLineupMutation(projectPath: string | null) {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (lineup: LineupInput) => api.saveLineup(lineup, projectPath),
    onSuccess: async (saved) => {
      queryClient.setQueryData(queryKeys.lineups(projectPath), (lineups: Lineup[] | undefined) =>
        withLineup(lineups, saved),
      )
      await queryClient.invalidateQueries({ queryKey: queryKeys.lineups(projectPath), exact: true })
      await queryClient.invalidateQueries({ queryKey: ALL_DEFAULT_LINEUPS })
    },
  })
}

export function useDeleteLineupMutation(projectPath: string | null) {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (id: LineupId) => api.deleteLineup(id, projectPath),
    onSuccess: async (_result, id) => {
      // The Host cleared a default that named it. Read that first: the page calls a stored default
      // stale when it names no listed Lineup, so dropping the Lineup from the list while the old
      // default is still cached would flash that notice.
      await queryClient.invalidateQueries({ queryKey: ALL_DEFAULT_LINEUPS })
      queryClient.setQueryData(queryKeys.lineups(projectPath), (lineups: Lineup[] | undefined) =>
        (lineups ?? []).filter((lineup) => lineup.id !== id),
      )
      await queryClient.invalidateQueries({ queryKey: queryKeys.lineups(projectPath), exact: true })
    },
  })
}

export const parallelWaggleDefaultsQueryOptions = queryOptions({
  queryKey: queryKeys.parallelWaggleDefaults,
  queryFn: () => api.getParallelWaggleDefaults(),
})

/**
 * Replaces the page-wide defaults. The page shows the change at once and puts the old values back
 * when the Host refuses it.
 */
export function useSetParallelWaggleDefaultsMutation() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (defaults: ParallelWaggleDefaults) => api.setParallelWaggleDefaults(defaults),
    onMutate: async (defaults) => {
      await queryClient.cancelQueries({ queryKey: queryKeys.parallelWaggleDefaults })
      const previous = queryClient.getQueryData(queryKeys.parallelWaggleDefaults)
      queryClient.setQueryData(queryKeys.parallelWaggleDefaults, defaults)
      return { previous }
    },
    onError: (_error, _defaults, context) => {
      if (context?.previous) {
        queryClient.setQueryData(queryKeys.parallelWaggleDefaults, context.previous)
      }
    },
    onSuccess: (stored) => {
      queryClient.setQueryData(queryKeys.parallelWaggleDefaults, stored)
    },
  })
}
