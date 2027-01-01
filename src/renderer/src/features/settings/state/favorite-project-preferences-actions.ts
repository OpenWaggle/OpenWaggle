import { MAX_FAVORITE_PROJECTS } from '@shared/constants/resource-limits'
import { api } from '@/shared/lib/ipc'
import type { PreferencesActions, PreferencesSet } from './preferences-store-types'

/**
 * Stars or unstars one project (CONTEXT.md, "Favorite project"). A new favorite joins the end, so
 * favorites keep the order they were starred in; the new session modal orders them itself. The
 * list comes from the Host, not this window's copy, so a removal or another window's star that
 * landed meanwhile is kept.
 */
async function writeFavoriteToggle(path: string, set: PreferencesSet) {
  const normalized = path.trim()
  if (normalized === '') return
  const current = (await api.getSettings()).favoriteProjects
  const favoriteProjects = current.includes(normalized)
    ? current.filter((entry) => entry !== normalized)
    : [...current, normalized]
  const result = await api.updateSettings({ favoriteProjects })
  if (!result.ok) throw new Error(result.error)
  // What the Host kept, which drops a star past its cap of favorites.
  const stored = (await api.getSettings()).favoriteProjects
  set((state) => ({ settings: { ...state.settings, favoriteProjects: stored } }))
  // The Host also drops a path that is not absolute, so only a full list means the cap.
  const overCap = stored.length >= MAX_FAVORITE_PROJECTS
  if (overCap && favoriteProjects.includes(normalized) && !stored.includes(normalized)) {
    throw new Error(`You can star up to ${String(MAX_FAVORITE_PROJECTS)} projects.`)
  }
}

export function createFavoriteProjectPreferencesActions(set: PreferencesSet) {
  // Toggles run one after another, each from the list the one before stored: two quick stars
  // both read the same list otherwise, and the second write drops the first (PR #825 review).
  let pending: Promise<void> = Promise.resolve()
  return {
    toggleFavoriteProject: (path) => {
      const next = pending.catch(() => undefined).then(() => writeFavoriteToggle(path, set))
      pending = next
      return next
    },
  } satisfies Pick<PreferencesActions, 'toggleFavoriteProject'>
}
