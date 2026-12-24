import type { LineupId } from '@shared/types/brand'
import type { Lineup, LineupInput, ParallelWaggleDefaults } from '@shared/types/parallel-waggle'
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/shared/lib/ipc'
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

/** Every scope's default Lineup, for after a Lineup changes or goes: which one is default may too. */
const ALL_DEFAULT_LINEUPS = ['defaultLineups'] as const

export function defaultLineupsQueryOptions(projectPath: string | null) {
  return queryOptions({
    queryKey: queryKeys.defaultLineups(projectPath),
    queryFn: () => api.getDefaultLineups(projectPath),
  })
}

/** Chooses, or with `null` clears, the default Lineup of the person's scope or of the project's. */
export function useSetDefaultLineupMutation() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (choice: { readonly id: LineupId | null; readonly projectPath: string | null }) =>
      api.setDefaultLineup(choice.id, choice.projectPath),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ALL_DEFAULT_LINEUPS }),
  })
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
      queryClient.setQueryData(queryKeys.lineups(projectPath), (lineups: Lineup[] | undefined) =>
        (lineups ?? []).filter((lineup) => lineup.id !== id),
      )
      await queryClient.invalidateQueries({ queryKey: queryKeys.lineups(projectPath), exact: true })
      await queryClient.invalidateQueries({ queryKey: ALL_DEFAULT_LINEUPS })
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
