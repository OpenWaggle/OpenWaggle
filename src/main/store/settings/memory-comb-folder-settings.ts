/**
 * The `memoryCombFolders` Setting (#622 decision 21): the folder Comb keeps Personal notes in, and
 * each project's notes, when the user chose one; none by default, which keeps them in user data.
 * Only full paths count. Changing a folder does not move notes: the old folder keeps the notes
 * saved there, and the new one starts with whatever notes it already holds.
 */
import { DEFAULT_MEMORY_COMB_FOLDERS, type MemoryCombFolders } from '@shared/types/memory'
import type { Settings } from '@shared/types/settings'
import { platformPath } from '../../platform/platform-services'
import { SETTINGS_KEY_MEMORY_COMB_FOLDERS } from './keys'
import { appendChangedSetting, type SettingsPatchWrite } from './settings-patch-writes'

function isFolderPath(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '' && platformPath().isAbsolute(value)
}

function resolveMemoryCombFolders(raw: unknown) {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return DEFAULT_MEMORY_COMB_FOLDERS
  }
  const personal = 'personal' in raw ? raw.personal : undefined
  const projects = 'projects' in raw ? raw.projects : undefined
  const projectEntries =
    typeof projects === 'object' && projects !== null && !Array.isArray(projects)
      ? Object.entries(projects).filter(
          (entry): entry is [string, string] => entry[0] !== '' && isFolderPath(entry[1]),
        )
      : []
  const folders: MemoryCombFolders = {
    personal: isFolderPath(personal) ? personal : null,
    projects: Object.fromEntries(projectEntries),
  }
  return folders
}

export function resolveStoredMemoryCombFolderSettings(storedSettings: {
  readonly [SETTINGS_KEY_MEMORY_COMB_FOLDERS]?: unknown
}) {
  return {
    memoryCombFolders: resolveMemoryCombFolders(
      Object.hasOwn(storedSettings, SETTINGS_KEY_MEMORY_COMB_FOLDERS)
        ? storedSettings[SETTINGS_KEY_MEMORY_COMB_FOLDERS]
        : undefined,
    ),
  }
}

export function resolveNextMemoryCombFolderSettings(current: Settings, partial: Partial<Settings>) {
  return {
    memoryCombFolders:
      partial.memoryCombFolders === undefined
        ? current.memoryCombFolders
        : resolveMemoryCombFolders(partial.memoryCombFolders),
  }
}

export function appendMemoryCombFolderSettingsWrites(
  writes: SettingsPatchWrite[],
  partial: Partial<Settings>,
  next: Settings,
) {
  appendChangedSetting(
    writes,
    partial.memoryCombFolders !== undefined,
    SETTINGS_KEY_MEMORY_COMB_FOLDERS,
    next.memoryCombFolders,
  )
}
