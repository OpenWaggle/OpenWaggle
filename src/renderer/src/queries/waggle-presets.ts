import type { WagglePresetId } from '@shared/types/brand'
import type { WagglePreset } from '@shared/types/waggle'
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/shared/lib/ipc'
import { queryKeys } from './query-keys'

export function wagglePresetsQueryOptions(projectPath: string | null) {
  return queryOptions({
    queryKey: queryKeys.wagglePresets(projectPath),
    queryFn: () => api.listWagglePresets(projectPath),
  })
}

export function useSaveWagglePresetMutation(projectPath: string | null) {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (preset: WagglePreset) => api.saveWagglePreset(preset, projectPath),
    onSuccess: async (saved) => {
      // The page shows what was saved at once; the refetch below confirms it.
      queryClient.setQueryData(
        queryKeys.wagglePresets(projectPath),
        (presets: WagglePreset[] | undefined) => {
          const list = presets ?? []
          return list.some((preset) => preset.id === saved.id)
            ? list.map((preset) => (preset.id === saved.id ? saved : preset))
            : [...list, saved]
        },
      )
      await queryClient.invalidateQueries({
        queryKey: queryKeys.wagglePresets(projectPath),
        exact: true,
      })
    },
  })
}

export function useDeleteWagglePresetMutation(projectPath: string | null) {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (presetId: WagglePresetId) => api.deleteWagglePreset(presetId, projectPath),
    onSuccess: async (_result, presetId) => {
      queryClient.setQueryData(
        queryKeys.wagglePresets(projectPath),
        (presets: WagglePreset[] | undefined) =>
          (presets ?? []).filter((preset) => preset.id !== presetId),
      )
      await queryClient.invalidateQueries({
        queryKey: queryKeys.wagglePresets(projectPath),
        exact: true,
      })
    },
  })
}
