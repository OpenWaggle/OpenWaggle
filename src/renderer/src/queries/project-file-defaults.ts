import { queryOptions } from '@tanstack/react-query'
import { api } from '@/shared/lib/ipc'

/**
 * One project's file-side defaults query. Only Settings reads it, so its key lives here rather
 * than in `queryKeys`, which the renderer entry loads.
 */
export function projectFileDefaultsQueryKey(projectPath: string) {
  return ['projectFileDefaults', projectPath] as const
}

/**
 * What a project's settings file says about a new Session's model: its shared default and its
 * provider scope (ADR 0074). The personal default is app state, read from Settings instead.
 */
export function projectFileDefaultsQueryOptions(projectPath: string) {
  return queryOptions({
    queryKey: projectFileDefaultsQueryKey(projectPath),
    queryFn: async () => {
      const preferences = await api.getProjectPreferences(projectPath)
      return {
        sharedDefaultModel: preferences?.sharedDefaultModel,
        providers: preferences?.providers,
      }
    },
  })
}
