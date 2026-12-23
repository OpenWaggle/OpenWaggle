import { projectMemorySettings } from '@shared/domain/project-memory-settings'
import type { MemoryNotesScope } from '@shared/types/memory-notes-page'
import type { ProjectMemorySettings } from '@shared/types/memory'
import type { Settings } from '@shared/types/settings'
import { api } from '@/shared/lib/ipc'
import type { PreferencesActions, PreferencesGet, PreferencesSet } from './preferences-store-types'

type MemorySettingKey =
  | 'memoryInChats'
  | 'memoryPersonalNotesInProjects'
  | 'memoryAskBeforeSaving'
  | 'memoryAlwaysLoadedLimit'

async function persist(patch: Partial<Settings>, set: PreferencesSet) {
  const result = await api.updateSettings(patch)
  if (!result.ok) throw new Error(result.error)
  set((state) => ({ settings: { ...state.settings, ...patch } }))
}

function setMemorySetting<K extends MemorySettingKey>(
  key: K,
  value: Settings[K],
  set: PreferencesSet,
) {
  return persist({ [key]: value }, set)
}

/** One project's two Memory switches (#622 decision 10), the other kept as it is. */
function setProjectMemory(
  projectPath: string,
  patch: ProjectMemorySettings,
  set: PreferencesSet,
  get: PreferencesGet,
) {
  const { memoryByProject } = get().settings
  const next = { ...projectMemorySettings(memoryByProject, projectPath), ...patch }
  return persist({ memoryByProject: { ...memoryByProject, [projectPath]: next } }, set)
}

/**
 * The folder Comb keeps a set of notes in, or null for the default. Notes already saved stay in
 * the folder they were saved to.
 */
function setMemoryCombFolder(
  scope: MemoryNotesScope,
  folder: string | null,
  set: PreferencesSet,
  get: PreferencesGet,
) {
  const current = get().settings.memoryCombFolders
  if (scope.kind === 'personal') {
    return persist({ memoryCombFolders: { ...current, personal: folder } }, set)
  }
  const projects = { ...current.projects }
  if (folder === null) delete projects[scope.projectPath]
  else projects[scope.projectPath] = folder
  return persist({ memoryCombFolders: { ...current, projects } }, set)
}

/**
 * Takes back the person's Allow of note links with `scheme` from one extension (Q53). Reads Settings
 * first: the Session Host saved the Allow, which this window may not have read yet.
 */
async function revokeExtensionOpenUrlScheme(
  extensionId: string,
  scheme: string,
  set: PreferencesSet,
) {
  const current = (await api.getSettings()).extensionOpenUrlSchemesAllowed
  const next = Object.fromEntries(
    Object.entries(current)
      .map(
        ([id, schemes]) =>
          [id, id === extensionId ? schemes.filter((s) => s !== scheme) : schemes] as const,
      )
      .filter(([, schemes]) => schemes.length > 0),
  )
  await persist({ extensionOpenUrlSchemesAllowed: next }, set)
}

/** The Memory page's switches, limit and folders (#622 decision 20). */
export function createMemoryPreferencesActions(set: PreferencesSet, get: PreferencesGet) {
  return {
    setMemoryInChats: (enabled) => setMemorySetting('memoryInChats', enabled, set),
    setMemoryPersonalNotesInProjects: (enabled) =>
      setMemorySetting('memoryPersonalNotesInProjects', enabled, set),
    setMemoryAskBeforeSaving: (enabled) => setMemorySetting('memoryAskBeforeSaving', enabled, set),
    setMemoryAlwaysLoadedLimit: (limit) => setMemorySetting('memoryAlwaysLoadedLimit', limit, set),
    setProjectMemory: (projectPath, patch) => setProjectMemory(projectPath, patch, set, get),
    setMemoryCombFolder: (scope, folder) => setMemoryCombFolder(scope, folder, set, get),
    revokeExtensionOpenUrlScheme: (extensionId, scheme) =>
      revokeExtensionOpenUrlScheme(extensionId, scheme, set),
  } satisfies Pick<
    PreferencesActions,
    | 'setMemoryInChats'
    | 'setMemoryPersonalNotesInProjects'
    | 'setMemoryAskBeforeSaving'
    | 'setMemoryAlwaysLoadedLimit'
    | 'setProjectMemory'
    | 'setMemoryCombFolder'
    | 'revokeExtensionOpenUrlScheme'
  >
}
