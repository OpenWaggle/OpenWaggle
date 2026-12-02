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

/**
 * One project's own runnable models, as Pi builds its catalog there: the project's extensions can
 * add providers, so Settings resolves each project's In use with its own catalog (ADR 0074).
 * `signedIn` names the signed-in providers, so a sign-in reads every project's catalog again.
 */
export function projectProviderModelsQueryOptions(projectPath: string, signedIn: string) {
  return queryOptions({
    queryKey: ['projectProviderModels', projectPath, signedIn] as const,
    queryFn: () => api.getProviderModels(projectPath, 'available'),
  })
}
