import { queryOptions } from '@tanstack/react-query'
import { api } from '@/shared/lib/ipc'
import { queryKeys } from './query-keys'

/**
 * What a project's settings file says about a new Session's model: its shared default and its
 * provider scope (ADR 0073). The personal default is app state, read from Settings instead.
 */
export function projectFileDefaultsQueryOptions(projectPath: string) {
  return queryOptions({
    queryKey: queryKeys.projectFileDefaults(projectPath),
    queryFn: async () => {
      const preferences = await api.getProjectPreferences(projectPath)
      return {
        sharedDefaultModel: preferences?.sharedDefaultModel,
        providers: preferences?.providers,
      }
    },
  })
}
