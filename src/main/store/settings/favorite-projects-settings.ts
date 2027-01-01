/**
 * The global `favoriteProjects` setting: the project paths the person starred so the new session
 * modal lists them first (CONTEXT.md, "Favorite project"), in the order they were starred.
 */
import { DEFAULT_SETTINGS, type Settings } from '@shared/types/settings'
import { SETTINGS_KEY_FAVORITE_PROJECTS } from './keys'
import { appendChangedSetting, type SettingsPatchWrite } from './settings-patch-writes'

export function sanitizeFavoriteProjects(paths: readonly string[]) {
  const seen = new Set<string>()
  const result: string[] = []
  for (const path of paths) {
    const trimmed = path.trim()
    if (trimmed === '' || seen.has(trimmed)) continue
    seen.add(trimmed)
    result.push(trimmed)
  }
  return result
}

export function resolveFavoriteProjects(raw: unknown) {
  return Array.isArray(raw) && raw.every((value) => typeof value === 'string')
    ? sanitizeFavoriteProjects(raw)
    : [...DEFAULT_SETTINGS.favoriteProjects]
}

export function resolveStoredFavoriteProjectsSettings(storedSettings: {
  readonly [SETTINGS_KEY_FAVORITE_PROJECTS]?: unknown
}) {
  return {
    favoriteProjects: resolveFavoriteProjects(storedSettings[SETTINGS_KEY_FAVORITE_PROJECTS]),
  }
}

export function resolveNextFavoriteProjectsSettings(current: Settings, partial: Partial<Settings>) {
  return {
    favoriteProjects:
      partial.favoriteProjects === undefined
        ? current.favoriteProjects
        : sanitizeFavoriteProjects(partial.favoriteProjects),
  }
}

export function appendFavoriteProjectsSettingsWrites(
  writes: SettingsPatchWrite[],
  partial: Partial<Settings>,
  next: Settings,
) {
  appendChangedSetting(
    writes,
    partial.favoriteProjects !== undefined,
    SETTINGS_KEY_FAVORITE_PROJECTS,
    next.favoriteProjects,
  )
}
