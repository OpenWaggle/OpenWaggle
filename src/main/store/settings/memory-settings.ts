/**
 * Settings > Memory's rules (#622 decisions 10 and 16), beside `memoryInChats`:
 * `memoryPersonalNotesInProjects` ("Use my Personal notes in projects", off until stage 6 sets the
 * release defaults), `memoryAlwaysLoadedLimit` (tokens, 800 by default) and `memoryByProject`
 * (each project's "Use my Personal notes here" and "Keep notes for this project"). A present value
 * of the wrong type is refused by persisted-settings validation rather than read as the default.
 */
import { ALWAYS_LOADED_LIMITS } from '@shared/constants/memory'
import type { ProjectMemorySettings } from '@shared/types/memory'
import { DEFAULT_SETTINGS, type Settings } from '@shared/types/settings'
import {
  SETTINGS_KEY_MEMORY_ALWAYS_LOADED_LIMIT,
  SETTINGS_KEY_MEMORY_BY_PROJECT,
  SETTINGS_KEY_MEMORY_PERSONAL_NOTES_IN_PROJECTS,
} from './keys'
import { appendChangedSetting, type SettingsPatchWrite } from './settings-patch-writes'

function resolvePersonalNotesInProjects(raw: unknown) {
  return typeof raw === 'boolean' ? raw : DEFAULT_SETTINGS.memoryPersonalNotesInProjects
}

function resolveAlwaysLoadedLimit(raw: unknown) {
  return (
    ALWAYS_LOADED_LIMITS.find((limit) => limit === raw) ?? DEFAULT_SETTINGS.memoryAlwaysLoadedLimit
  )
}

function projectSwitches(raw: unknown) {
  if (typeof raw !== 'object' || raw === null) return undefined
  const usePersonalNotes = 'usePersonalNotes' in raw ? raw.usePersonalNotes : undefined
  const keepProjectNotes = 'keepProjectNotes' in raw ? raw.keepProjectNotes : undefined
  const switches: ProjectMemorySettings = {
    ...(typeof usePersonalNotes === 'boolean' ? { usePersonalNotes } : {}),
    ...(typeof keepProjectNotes === 'boolean' ? { keepProjectNotes } : {}),
  }
  return switches
}

function resolveByProject(raw: unknown) {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return DEFAULT_SETTINGS.memoryByProject
  }
  return Object.fromEntries(
    Object.entries(raw).flatMap(([projectPath, value]) => {
      const switches = projectSwitches(value)
      return switches ? [[projectPath, switches] as const] : []
    }),
  )
}

export function resolveStoredMemorySettings(storedSettings: {
  readonly [SETTINGS_KEY_MEMORY_PERSONAL_NOTES_IN_PROJECTS]?: unknown
  readonly [SETTINGS_KEY_MEMORY_ALWAYS_LOADED_LIMIT]?: unknown
  readonly [SETTINGS_KEY_MEMORY_BY_PROJECT]?: unknown
}) {
  const has = (key: keyof typeof storedSettings) => Object.hasOwn(storedSettings, key)
  return {
    memoryPersonalNotesInProjects: resolvePersonalNotesInProjects(
      has(SETTINGS_KEY_MEMORY_PERSONAL_NOTES_IN_PROJECTS)
        ? storedSettings[SETTINGS_KEY_MEMORY_PERSONAL_NOTES_IN_PROJECTS]
        : undefined,
    ),
    memoryAlwaysLoadedLimit: resolveAlwaysLoadedLimit(
      has(SETTINGS_KEY_MEMORY_ALWAYS_LOADED_LIMIT)
        ? storedSettings[SETTINGS_KEY_MEMORY_ALWAYS_LOADED_LIMIT]
        : undefined,
    ),
    memoryByProject: resolveByProject(
      has(SETTINGS_KEY_MEMORY_BY_PROJECT)
        ? storedSettings[SETTINGS_KEY_MEMORY_BY_PROJECT]
        : undefined,
    ),
  }
}

export function resolveNextMemorySettings(current: Settings, partial: Partial<Settings>) {
  return {
    memoryPersonalNotesInProjects:
      partial.memoryPersonalNotesInProjects === undefined
        ? current.memoryPersonalNotesInProjects
        : resolvePersonalNotesInProjects(partial.memoryPersonalNotesInProjects),
    memoryAlwaysLoadedLimit:
      partial.memoryAlwaysLoadedLimit === undefined
        ? current.memoryAlwaysLoadedLimit
        : resolveAlwaysLoadedLimit(partial.memoryAlwaysLoadedLimit),
    memoryByProject:
      partial.memoryByProject === undefined
        ? current.memoryByProject
        : resolveByProject(partial.memoryByProject),
  }
}

export function appendMemorySettingsWrites(
  writes: SettingsPatchWrite[],
  partial: Partial<Settings>,
  next: Settings,
) {
  appendChangedSetting(
    writes,
    partial.memoryPersonalNotesInProjects !== undefined,
    SETTINGS_KEY_MEMORY_PERSONAL_NOTES_IN_PROJECTS,
    next.memoryPersonalNotesInProjects,
  )
  appendChangedSetting(
    writes,
    partial.memoryAlwaysLoadedLimit !== undefined,
    SETTINGS_KEY_MEMORY_ALWAYS_LOADED_LIMIT,
    next.memoryAlwaysLoadedLimit,
  )
  appendChangedSetting(
    writes,
    partial.memoryByProject !== undefined,
    SETTINGS_KEY_MEMORY_BY_PROJECT,
    next.memoryByProject,
  )
}
