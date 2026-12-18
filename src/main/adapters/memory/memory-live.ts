/**
 * The Host's Memory services: the active Memory provider, Comb over the folders in OpenWaggle's
 * user data (or the ones the user chose in Settings > Memory) or the Vault provider over the
 * user's Obsidian vault (#622 decision 24), as `memoryProvider` names at each operation; the
 * Environment identity every Note records (decision 21), and what each Session was shown of its
 * notes, for the updates it gets when they change (decision 3).
 */
import * as Effect from 'effect/Effect'
import { Layer } from 'effect'
import {
  withSearchResultScrubbing,
  withSecretScrubbing,
} from '../../application/memory/secret-scrubbing-memory-provider'
import { selectedMemoryProvider } from '../../application/memory/selected-memory-provider'
import { appPaths } from '../../desktop-shell/app-paths'
import { EnvironmentIdentity } from '../../ports/environment-identity'
import { MemoryActivityLog } from '../../ports/memory-activity-log'
import { MemoryProvider, MemoryProviderError } from '../../ports/memory-provider'
import { MemoryProviders } from '../../ports/memory-providers'
import { type MemoryStoreFolder, MemoryStoreFolders } from '../../ports/memory-store-folder'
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
import { defaultSessionEmbeddingModel } from '../multilingual-e5-session-embedding-model'
import { combStoreFolder } from './comb-folders'
import { createCombMemoryProvider } from './comb-memory-provider'
import { lazyVaultOperations, loadMemoryVaultCode } from './memory-vault'
import { createVaultMemoryProvider } from './vault-memory-provider'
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

/** The Vault provider's search indexes, with the Session Host's state and never in the vault. */
const VAULT_INDEX_DIRECTORY = 'memory-vault-index'

function settingsUnavailable(error: unknown) {
  return new MemoryProviderError('unavailable', 'Settings could not be read.', { cause: error })
}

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
        Effect.mapError(settingsUnavailable),
      ),
  }
}

function currentSettings(settings: SettingsServiceShape) {
  return settings.get().pipe(Effect.mapError(settingsUnavailable))
}

/**
 * Every provider Settings > Memory can choose, each reaching its callers through secret scrubbing
 * (#622 decision 6); the vault's search results are scrubbed too, as its pages were never saved
 * through OpenWaggle (decision 24).
 */
const MemoryProvidersLive = Layer.effect(
  MemoryProviders,
  Effect.gen(function* () {
    const settings = yield* SettingsService
    // The vault's code loads, and its indexes open, at the first operation that uses the vault.
    const opened = yield* Effect.acquireRelease(
      Effect.sync(() =>
        lazyVaultOperations({
          folder: platformPath().join(
            sessionHostStateRoot(appPaths.userData()),
            VAULT_INDEX_DIRECTORY,
          ),
          model: defaultSessionEmbeddingModel,
        }),
      ),
      (vault) => Effect.promise(() => vault.close()),
    )
    const vault = createVaultMemoryProvider({
      settings: () => currentSettings(settings).pipe(Effect.map((current) => current.memoryVault)),
      operations: opened.operations,
    })
    return {
      byChoice: {
        comb: withSecretScrubbing(createCombMemoryProvider(combFolderOptions(settings))),
        vault: withSecretScrubbing(withSearchResultScrubbing(vault)),
      },
    }
  }),
).pipe(Layer.provide(SettingsService.Live))

/**
 * The provider `memoryProvider` names at each operation, over the same instances as
 * `MemoryProviders`, so a copy before a switch writes where the switched provider reads.
 */
const MemoryProviderLive = Layer.effect(
  MemoryProvider,
  Effect.gen(function* () {
    const settings = yield* SettingsService
    const { byChoice } = yield* MemoryProviders
    // No settings read while the layer is built: the settings store reads through this runtime.
    return selectedMemoryProvider({
      active: () => currentSettings(settings).pipe(Effect.map((current) => current.memoryProvider)),
      providers: byChoice,
    })
  }),
).pipe(Layer.provideMerge(MemoryProvidersLive), Layer.provide(SettingsService.Live))

/**
 * Where the active provider keeps each set, for Settings > Memory's folder card: Comb's folder, or
 * the agent's folder in the vault (chosen by the user, so never created here).
 */
const MemoryStoreFoldersLive = Layer.effect(
  MemoryStoreFolders,
  Effect.gen(function* () {
    const settings = yield* SettingsService
    const options = combFolderOptions(settings)
    return {
      folderOf: (scope) =>
        Effect.gen(function* () {
          const current = yield* currentSettings(settings)
          if (current.memoryProvider === 'comb') return yield* combStoreFolder(options, scope)
          const { folder } = current.memoryVault
          if (folder === null) {
            return yield* Effect.fail(
              new MemoryProviderError(
                'unavailable',
                'No vault folder is chosen in Settings > Memory.',
              ),
            )
          }
          const code = yield* Effect.tryPromise({
            try: loadMemoryVaultCode,
            catch: (cause) =>
              new MemoryProviderError('unavailable', 'The vault could not be read.', { cause }),
          })
          const relative = code.agentFolderOf(code.vaultLayout(current.memoryVault), scope)
          const store: MemoryStoreFolder = {
            path: platformPath().join(folder, ...relative.split('/')),
            chosen: true,
          }
          return store
        }),
    } satisfies MemoryStoreFolders['Service']
  }),
).pipe(Layer.provide(SettingsService.Live))

export const MemoryServicesLive = Layer.mergeAll(
  MemoryProviderLive,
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
  MemoryStoreFoldersLive,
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
