/**
 * The Host's Memory services: Comb over the folders in OpenWaggle's user data, or the ones the
 * user chose in Settings > Memory, the Environment identity every Note records (#622 decision
 * 21), and what each Session was shown of its notes, for the updates it gets when they change
 * (decision 3).
 */
import * as Effect from 'effect/Effect'
import { Layer } from 'effect'
import { withSecretScrubbing } from '../../application/memory/secret-scrubbing-memory-provider'
import { appPaths } from '../../desktop-shell/app-paths'
import { EnvironmentIdentity } from '../../ports/environment-identity'
import { MemoryActivityLog } from '../../ports/memory-activity-log'
import { MemoryProvider, MemoryProviderError } from '../../ports/memory-provider'
import { MemoryStoreFolders } from '../../ports/memory-store-folder'
import { ReplacedNotesStore } from '../../ports/replaced-notes-store'
import { SeenNotesStore } from '../../ports/seen-notes-store'
import { StoppedUndosStore } from '../../ports/stopped-undos-store'
import { platformPath } from '../../platform/platform-services'
import { SettingsService, type SettingsServiceShape } from '../../services/settings-service'
import { sessionHostStateRoot } from '../../boot/session-host-layout'
import {
  createFileEnvironmentIdentity,
  ENVIRONMENT_IDENTITY_FILE,
} from '../file-environment-identity'
import { combStoreFolder } from './comb-folders'
import { createCombMemoryProvider } from './comb-memory-provider'
import { createFileMemoryActivityLog } from './file-memory-activity-log'
import { createFileReplacedNotesStore } from './file-replaced-notes-store'
import { createFileSeenNotesStore } from './file-seen-notes-store'
import { createFileStoppedUndosStore } from './file-stopped-undos-store'

/** Comb's default folders under user data: Personal notes, and a folder per project. */
const COMB_ROOT_DIRECTORY = 'memory'
const PERSONAL_NOTES_DIRECTORY = 'personal'
const PROJECT_NOTES_DIRECTORY = 'projects'
/**
 * OpenWaggle's own record of what each Session was shown, kept with the Session Host's state and
 * never in a notes folder, which the person may choose and share.
 */
const SEEN_NOTES_DIRECTORY = 'memory-seen-notes'
/** Settings > Memory's local counts (#622 decision 18), with the Session Host's state. */
const ACTIVITY_FILE = 'memory-activity.json'
/** The notes corrections replaced, by ID, so their save rows read "Replaced" (#622). */
const REPLACED_NOTES_FILE = 'memory-replaced-notes.json'
/** The Undos of note changes that stopped partway, so their rows offer Undo again (#622). */
const STOPPED_UNDOS_FILE = 'memory-stopped-undos.json'

/** Comb's folders: the defaults under user data, and the ones chosen in Settings > Memory. */
function combFolderOptions(settings: SettingsServiceShape) {
  const path = platformPath()
  const root = path.join(appPaths.userData(), COMB_ROOT_DIRECTORY)
  return {
    personalFolder: path.join(root, PERSONAL_NOTES_DIRECTORY),
    projectsFolder: path.join(root, PROJECT_NOTES_DIRECTORY),
    chosenFolders: () =>
      settings.get().pipe(
        Effect.map((current) => current.memoryCombFolders),
        Effect.mapError(
          (error) =>
            new MemoryProviderError('unavailable', 'Settings could not be read.', {
              cause: error,
            }),
        ),
      ),
  }
}

/** Comb, reaching every caller through secret scrubbing (#622 decision 6). */
const CombMemoryProviderLive = Layer.effect(
  MemoryProvider,
  Effect.gen(function* () {
    const settings = yield* SettingsService
    return withSecretScrubbing(createCombMemoryProvider(combFolderOptions(settings)))
  }),
).pipe(Layer.provide(SettingsService.Live))

/** Where Comb keeps each set, for Settings > Memory's folder card. */
const CombStoreFoldersLive = Layer.effect(
  MemoryStoreFolders,
  Effect.gen(function* () {
    const options = combFolderOptions(yield* SettingsService)
    return {
      folderOf: (scope) => combStoreFolder(options, scope),
    } satisfies MemoryStoreFolders['Service']
  }),
).pipe(Layer.provide(SettingsService.Live))

export const MemoryServicesLive = Layer.mergeAll(
  CombMemoryProviderLive,
  Layer.sync(EnvironmentIdentity, () =>
    createFileEnvironmentIdentity(
      platformPath().join(sessionHostStateRoot(appPaths.userData()), ENVIRONMENT_IDENTITY_FILE),
    ),
  ),
  Layer.sync(SeenNotesStore, () =>
    createFileSeenNotesStore(
      platformPath().join(sessionHostStateRoot(appPaths.userData()), SEEN_NOTES_DIRECTORY),
    ),
  ),
  CombStoreFoldersLive,
  Layer.sync(MemoryActivityLog, () =>
    createFileMemoryActivityLog(
      platformPath().join(sessionHostStateRoot(appPaths.userData()), ACTIVITY_FILE),
    ),
  ),
  Layer.sync(ReplacedNotesStore, () =>
    createFileReplacedNotesStore(
      platformPath().join(sessionHostStateRoot(appPaths.userData()), REPLACED_NOTES_FILE),
    ),
  ),
  Layer.sync(StoppedUndosStore, () =>
    createFileStoppedUndosStore(
      platformPath().join(sessionHostStateRoot(appPaths.userData()), STOPPED_UNDOS_FILE),
    ),
  ),
)
