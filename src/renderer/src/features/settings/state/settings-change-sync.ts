import { setRuntimeAppearancePreferences } from '@/shared/lib/appearance-preferences-runtime'
import { api } from '@/shared/lib/ipc'
import { createRendererLogger } from '@/shared/lib/logger'
import { setRuntimeSyntaxThemeSelections } from '@/shared/lib/syntax/syntax-theme-runtime'
import { usePreferencesStore } from './preferences-store'

const logger = createRendererLogger('preferences')

/** Counts re-reads; only the latest one applies. */
let rereadRevision = 0

/** Stops waiting for the first load, while a change heard before it waits to be read. */
let waitingForFirstLoad: (() => void) | null = null

/**
 * A change heard before this window's first load finished: that load may have read Settings just
 * before the write, so they are read again once it has.
 */
function rereadAfterFirstLoad() {
  waitingForFirstLoad ??= usePreferencesStore.subscribe((state) => {
    if (!state.isLoaded) return
    waitingForFirstLoad?.()
    waitingForFirstLoad = null
    void applyChangedSettings()
  })
}

/**
 * Another window changed Settings (`settings:changed`): take everything it wrote, but keep this
 * window's open project and that project's file-side settings, which it reads again. A Session
 * pop-out opens its Session's project and the main window keeps its own
 * (`docs/specs/session-pop-out.md`, "State shared between windows"). Until this window's first
 * load finishes there is nothing to merge into; the change is read once it has.
 */
export async function applyChangedSettings() {
  if (!usePreferencesStore.getState().isLoaded) {
    rereadAfterFirstLoad()
    return
  }
  const revision = ++rereadRevision
  try {
    const next = await api.getSettings()
    if (revision !== rereadRevision) return
    const { projectPath } = usePreferencesStore.getState().settings
    setRuntimeSyntaxThemeSelections(next.syntaxThemeSelections)
    setRuntimeAppearancePreferences(next.appearancePreferences)
    usePreferencesStore.setState({
      settings: { ...next, projectPath },
      persistedAppearancePreferences: next.appearancePreferences,
    })
    if (projectPath !== null) {
      await usePreferencesStore.getState().loadProjectPreferences(projectPath)
    }
  } catch (error) {
    logger.warn('Could not read the Settings another window changed', { error: String(error) })
  }
}
