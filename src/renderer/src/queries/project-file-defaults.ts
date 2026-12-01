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
 * provider scope (ADR 0074), or null without preferences. Its personal default is app state, which
 * Settings reads from the settings store instead.
 */
export function projectFileDefaultsQueryOptions(projectPath: string) {
  return queryOptions({
    queryKey: projectFileDefaultsQueryKey(projectPath),
    queryFn: () => api.getProjectPreferences(projectPath),
  })
}
