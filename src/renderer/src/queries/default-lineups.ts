import type { LineupId } from '@shared/types/brand'
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/shared/lib/ipc'
import { queryKeys } from './query-keys'

/** Every scope's default Lineup, for after a Lineup changes or goes: which one is default may too. */
export const ALL_DEFAULT_LINEUPS = ['defaultLineups'] as const

/**
 * The default Lineups of the person and, with a project, the project. Apart from
 * `parallel-waggle.ts` (the Lineup mutations) because the Ask other models picker's host, which
 * the first load imports, reads it too.
 */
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
