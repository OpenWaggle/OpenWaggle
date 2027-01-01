import { api } from '@/shared/lib/ipc'
import type { PreferencesActions, PreferencesGet, PreferencesSet } from './preferences-store-types'

/**
 * Stars or unstars one project (CONTEXT.md, "Favorite project"). A new favorite joins the end, so
 * favorites keep the order they were starred in; the new session modal orders them itself.
 */
async function toggleFavoriteProject(path: string, set: PreferencesSet, get: PreferencesGet) {
  const normalized = path.trim()
  if (normalized === '') return
  const current = get().settings.favoriteProjects
  const favoriteProjects = current.includes(normalized)
    ? current.filter((entry) => entry !== normalized)
    : [...current, normalized]
  const result = await api.updateSettings({ favoriteProjects })
  if (!result.ok) throw new Error(result.error)
  set((state) => ({ settings: { ...state.settings, favoriteProjects } }))
}

export function createFavoriteProjectPreferencesActions(set: PreferencesSet, get: PreferencesGet) {
  return {
    toggleFavoriteProject: (path) => toggleFavoriteProject(path, set, get),
  } satisfies Pick<PreferencesActions, 'toggleFavoriteProject'>
}
