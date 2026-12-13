import { useProviderStore } from '@/features/providers/state'
import { api } from '@/shared/lib/ipc'
import { createRendererLogger } from '@/shared/lib/logger'

const logger = createRendererLogger('preferences')

/**
 * A project whose preferences cannot be read, as one whose `.openwaggle` is a link to nothing,
 * still opens. An unreadable file resolves to `unreadable`, a missing one to `null`, so a failed
 * re-read of the same project keeps what it had while a missing file clears it.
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
/** The project whose file-side settings the provider store holds. */
let loadedProjectPath: string | null = null

/**
 * Reads the opened project's file-side settings the composer needs: its provider scope and its
 * shared default model. Opening a project never changes the app-wide Default model (ADR 0074).
 * A read that a newer read overtook, such as the next project's, is dropped; a read that a shared
 * default write overtook still applies its provider scope but keeps the written default. An
 * unreadable file keeps what the same project had, but never another project's values.
 */
export async function loadProjectPreferences(projectPath: string) {
  const revision = ++projectFileReadRevision
  const writeRevision = sharedDefaultWriteRevision
  const read = await readProjectPreferences(projectPath)
  if (revision !== projectFileReadRevision) return
  if (read === 'unreadable' && loadedProjectPath === projectPath) return
  loadedProjectPath = projectPath
  const prefs = read === 'unreadable' ? null : read
  const providerStore = useProviderStore.getState()
  providerStore.setProjectProviderOverride(prefs?.providers)
  if (writeRevision === sharedDefaultWriteRevision) {
    providerStore.setProjectSharedDefaultModel(prefs?.sharedDefaultModel)
  }
}

/** Records a shared default write, so a read it overtook keeps the written value. */
export function noteSharedDefaultWrite() {
  sharedDefaultWriteRevision += 1
}

/** No project is open: nothing file-side applies, and a read still in flight is dropped. */
export function clearProjectPreferences() {
  projectFileReadRevision += 1
  loadedProjectPath = null
  const providerStore = useProviderStore.getState()
  providerStore.setProjectProviderOverride(undefined)
  providerStore.setProjectSharedDefaultModel(undefined)
}
