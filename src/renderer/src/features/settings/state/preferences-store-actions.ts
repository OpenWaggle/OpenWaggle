import { SupportedModelId } from '@shared/types/brand'
import { DEFAULT_SETTINGS, type Settings } from '@shared/types/settings'
import {
  DEFAULT_SHORTCUT_RULES,
  type ShortcutBinding,
  type ShortcutBindings,
  type ShortcutCommand,
  type ShortcutRules,
} from '@shared/types/shortcuts'
import { useProviderStore } from '@/features/providers/state'
import { setRuntimeAppearancePreferences } from '@/shared/lib/appearance-preferences-runtime'
import { api } from '@/shared/lib/ipc'
import { createRendererLogger } from '@/shared/lib/logger'
import { setRuntimeSyntaxThemeSelections } from '@/shared/lib/syntax/syntax-theme-runtime'
import {
  persistAppearanceMotion,
  persistAppearanceTerminalPalette,
  persistAppearanceTypography,
} from './appearance-preferences-actions'
import { createBrowserAndScalarPreferencesActions } from './browser-preferences-actions'
import { createPiSessionContinuationPreferencesActions } from './pi-session-continuation-preferences-actions'
import type { PreferencesActions, PreferencesGet, PreferencesSet } from './preferences-store-types'
import { createProjectHivePreferencesActions } from './project-hive-preferences-actions'
import {
  persistProjectPreference,
  removeModelAndReferences,
  removeProjectModelTracked,
} from './project-preference-writes'

const MAX_FAVORITE_MODELS = 100
const MAX_RECENT_PROJECTS = 10
const logger = createRendererLogger('preferences')
let syntaxThemeWriteQueue = Promise.resolve()

function mergeSettings(set: PreferencesSet, patch: Partial<Settings>) {
  set((state) => ({ settings: { ...state.settings, ...patch } }))
}

function appendRecentProject(paths: readonly string[], path: string) {
  const normalized = path.trim()
  if (!normalized || paths.includes(normalized)) return paths
  return [...paths, normalized].slice(-MAX_RECENT_PROJECTS)
}

async function loadSettings(
  set: PreferencesSet,
  get: PreferencesGet,
  prefetched?: Promise<Settings>,
) {
  try {
    const settings = await (prefetched ?? api.getSettings())
    setRuntimeSyntaxThemeSelections(settings.syntaxThemeSelections)
    setRuntimeAppearancePreferences(settings.appearancePreferences)
    set({
      settings,
      persistedAppearancePreferences: settings.appearancePreferences,
      isLoaded: false,
      loadError: null,
    })
    if (settings.projectPath) await get().loadProjectPreferences(settings.projectPath)
    set({ isLoaded: true, loadError: null })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to load settings'
    set({ isLoaded: true, loadError: message })
  }
}

async function setProjectPath(path: string | null, set: PreferencesSet, get: PreferencesGet) {
  const { settings } = get()
  const recentProjects = path
    ? appendRecentProject(settings.recentProjects, path)
    : settings.recentProjects
  await api.updateSettings({ projectPath: path, recentProjects })
  mergeSettings(set, { projectPath: path, recentProjects })
  if (path) {
    await get().loadProjectPreferences(path)
    await useProviderStore.getState().loadProviderModels(get().settings)
  }
}

/** Enabled models curate the picker; they never rewrite a deliberate default (ADR 0074). */
async function setEnabledModels(models: string[], set: PreferencesSet) {
  const enabledModels = models.map(SupportedModelId)
  await api.setEnabledModels(enabledModels)
  mergeSettings(set, { enabledModels })
}

/**
 * A project whose preferences cannot be read, as one whose `.openwaggle` is a link to nothing,
 * keeps the current settings; opening it does not fail for that. An unreadable file resolves to
 * `unreadable`, a missing one to `null`, so only a missing file clears what the project had.
 */
async function readProjectPreferences(projectPath: string) {
  try {
    return await api.getProjectPreferences(projectPath)
  } catch (error) {
    logger.warn('Could not read the project preferences; keeping the current settings', {
      projectPath,
      error: error instanceof Error ? error.message : String(error),
    })
    return 'unreadable' as const
  }
}

/** Counts reads of the open project's file-side settings; only the latest read applies. */
let projectFileReadRevision = 0
/** Counts shared default writes; a read that one overtook keeps the written value. */
let sharedDefaultWriteRevision = 0

/**
 * Reads the opened project's file-side settings the composer needs: its provider scope and its
 * shared default model. Opening a project never changes the app-wide Default model (ADR 0074).
 * A read that a newer read overtook, such as the next project's, is dropped; a read that a shared
 * default write overtook still applies its provider scope but keeps the written default.
 */
async function loadProjectPreferences(projectPath: string) {
  const revision = ++projectFileReadRevision
  const writeRevision = sharedDefaultWriteRevision
  const prefs = await readProjectPreferences(projectPath)
  if (revision !== projectFileReadRevision || prefs === 'unreadable') return
  const providerStore = useProviderStore.getState()
  providerStore.setProjectProviderOverride(prefs?.providers)
  if (writeRevision === sharedDefaultWriteRevision) {
    providerStore.setProjectSharedDefaultModel(prefs?.sharedDefaultModel)
  }
}

/**
 * Sets or clears (`null`) one project's personal or shared default model (ADR 0074), then mirrors
 * the personal defaults the backend stored under the project's canonical path.
 */
async function setProjectDefaultModel(
  projectPath: string,
  update: Parameters<PreferencesActions['setProjectDefaultModel']>[1],
  set: PreferencesSet,
  get: PreferencesGet,
) {
  const storedPath = (await persistProjectPreference(projectPath, update, set, get)) ?? projectPath
  if (update.personalDefaultModel !== undefined) {
    const { selectedModelsByProject } = await api.getSettings()
    mergeSettings(set, { selectedModelsByProject })
  }
  const openProject = get().settings.projectPath
  if (
    update.sharedDefaultModel !== undefined &&
    (openProject === projectPath || openProject === storedPath)
  ) {
    sharedDefaultWriteRevision += 1
    useProviderStore.getState().setProjectSharedDefaultModel(update.sharedDefaultModel ?? undefined)
  }
  return storedPath
}

async function persistShortcutBindings(shortcutBindings: ShortcutBindings, set: PreferencesSet) {
  const result = await api.updateSettings({ shortcutBindings })
  if (!result.ok) throw new Error(result.error)

  const persistedSettings = await api.getSettings()
  mergeSettings(set, {
    shortcutBindings: persistedSettings.shortcutBindings,
    shortcutRules: persistedSettings.shortcutRules,
  })
}

async function persistShortcutRules(shortcutRules: ShortcutRules, set: PreferencesSet) {
  const result = await api.updateSettings({ shortcutRules })
  if (!result.ok) throw new Error(result.error)

  const persistedSettings = await api.getSettings()
  mergeSettings(set, {
    shortcutBindings: persistedSettings.shortcutBindings,
    shortcutRules: persistedSettings.shortcutRules,
  })
}

async function persistExtensionPanelShortcutBindings(
  extensionPanelShortcutBindings: Settings['extensionPanelShortcutBindings'],
  set: PreferencesSet,
) {
  const result = await api.updateSettings({ extensionPanelShortcutBindings })
  if (!result.ok) throw new Error(result.error)

  const persistedSettings = await api.getSettings()
  mergeSettings(set, {
    extensionPanelShortcutBindings: persistedSettings.extensionPanelShortcutBindings,
  })
}

function assertSettingsUpdateSucceeded(result: Awaited<ReturnType<typeof api.updateSettings>>) {
  if (!result.ok) throw new Error(result.error)
}

function persistSyntaxThemeSelection(
  variant: Parameters<PreferencesActions['setSyntaxTheme']>[0],
  themeId: Parameters<PreferencesActions['setSyntaxTheme']>[1],
  set: PreferencesSet,
  get: PreferencesGet,
) {
  const write = syntaxThemeWriteQueue
    .catch(() => undefined)
    .then(async () => {
      const syntaxThemeSelections = {
        ...get().settings.syntaxThemeSelections,
        [variant]: themeId,
      }
      assertSettingsUpdateSucceeded(await api.updateSettings({ syntaxThemeSelections }))
      setRuntimeSyntaxThemeSelections(syntaxThemeSelections)
      mergeSettings(set, { syntaxThemeSelections })
    })
  syntaxThemeWriteQueue = write
  return write
}

function createAppearancePreferencesActions(set: PreferencesSet, get: PreferencesGet) {
  return {
    setSyntaxTheme: (
      variant: Parameters<PreferencesActions['setSyntaxTheme']>[0],
      themeId: Parameters<PreferencesActions['setSyntaxTheme']>[1],
    ) => persistSyntaxThemeSelection(variant, themeId, set, get),
    setAppearanceTypography: (
      typography: Parameters<PreferencesActions['setAppearanceTypography']>[0],
    ) => persistAppearanceTypography(typography, set, get),
    setAppearanceTerminalPalette: (
      palette: Parameters<PreferencesActions['setAppearanceTerminalPalette']>[0],
    ) => persistAppearanceTerminalPalette(palette, set, get),
    setAppearanceMotion: (motion: Parameters<PreferencesActions['setAppearanceMotion']>[0]) =>
      persistAppearanceMotion(motion, set, get),
  }
}

export function createPreferencesActions(set: PreferencesSet, get: PreferencesGet) {
  return {
    ...createBrowserAndScalarPreferencesActions(set),
    ...createProjectHivePreferencesActions(set, get),
    ...createPiSessionContinuationPreferencesActions(set, get),
    ...createAppearancePreferencesActions(set, get),
    loadSettings: (prefetched) => loadSettings(set, get, prefetched),
    // The app-wide Default model, set only in Settings > Connections > Default model (ADR 0074).
    setSelectedModel: async (model) => {
      assertSettingsUpdateSucceeded(await api.updateSettings({ selectedModel: model }))
      mergeSettings(set, { selectedModel: model })
    },
    setProjectDefaultModel: (projectPath, update) =>
      setProjectDefaultModel(projectPath, update, set, get),
    toggleFavoriteModel: async (model) => {
      const trimmed = model.trim()
      if (!trimmed) return
      const normalizedModel = SupportedModelId(trimmed)
      const { settings } = get()
      const isFavorite = settings.favoriteModels.includes(normalizedModel)
      const favoriteModels: SupportedModelId[] = isFavorite
        ? settings.favoriteModels.filter((entry) => entry !== normalizedModel)
        : [
            normalizedModel,
            ...settings.favoriteModels.filter((entry) => entry !== normalizedModel),
          ].slice(0, MAX_FAVORITE_MODELS)
      await api.updateSettings({ favoriteModels })
      mergeSettings(set, { favoriteModels })
    },
    setProjectPath: (path) => setProjectPath(path, set, get),
    pushRecentProject: async (path) => {
      const normalized = path.trim()
      if (!normalized) return
      const { settings } = get()
      const recentProjects = appendRecentProject(settings.recentProjects, normalized)
      assertSettingsUpdateSucceeded(await api.updateSettings({ recentProjects }))
      mergeSettings(set, { recentProjects })
    },
    removeRecentProject: async (path) => {
      const { settings } = get()
      const recentProjects = settings.recentProjects.filter((project) => project !== path)
      await api.updateSettings({ recentProjects })
      mergeSettings(set, { recentProjects })
    },
    setEnabledModels: (models) => setEnabledModels(models, set),
    setProjectDisplayName: async (path, name) => {
      const { settings } = get()
      const projectDisplayNames = { ...settings.projectDisplayNames, [path]: name }
      await api.updateSettings({ projectDisplayNames })
      mergeSettings(set, { projectDisplayNames })
    },
    setShortcutBinding: async (command: ShortcutCommand, binding: ShortcutBinding | null) => {
      const { settings } = get()
      const shortcutBindings = { ...settings.shortcutBindings, [command]: binding }
      await persistShortcutBindings(shortcutBindings, set)
    },
    setShortcutRules: (shortcutRules: ShortcutRules) => persistShortcutRules(shortcutRules, set),
    setExtensionPanelShortcutBinding: async (surfaceId, binding) => {
      const { [surfaceId]: _previous, ...others } = get().settings.extensionPanelShortcutBindings
      await persistExtensionPanelShortcutBindings(
        binding === null ? others : { ...others, [surfaceId]: binding },
        set,
      )
    },
    resetShortcutBindings: async () => {
      await persistShortcutBindings(DEFAULT_SETTINGS.shortcutBindings, set)
    },
    resetShortcutRules: () => persistShortcutRules(DEFAULT_SHORTCUT_RULES, set),
    clearProjectDisplayName: async (path) => {
      const { settings } = get()
      const { [path]: _ignored, ...projectDisplayNames } = settings.projectDisplayNames
      await api.updateSettings({ projectDisplayNames })
      mergeSettings(set, { projectDisplayNames })
    },
    removeProjectReferences: async (path) => {
      // Any in-flight model write for this project is awaited first so the deletion cannot be
      // overtaken by it and resurrected afterwards. The whole removal completes BEFORE the project
      // disappears from the renderer state: if it fails, the entry stays visible and retryable
      // instead of silently abandoning the stored model.
      const { references } = await removeProjectModelTracked(path, () =>
        removeModelAndReferences(path),
      )
      mergeSettings(set, references)
    },
    loadProjectPreferences: (projectPath) => loadProjectPreferences(projectPath),
  } satisfies PreferencesActions
}
