import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { ExtensionBuildRunnerLive } from './adapters/extension-build-runner'
import { FilesystemExtensionDirectoryRepositoryLive } from './adapters/extensions/extension-directory-repository'
import { FilesystemExtensionPanelIconResolverLive } from './adapters/extensions/panel-icon-resolver'
import { FilesystemExtensionInstallRepositoryLive } from './adapters/filesystem-extension-install-repository'
import { FilesystemExtensionPackageDiscoveryLive } from './adapters/filesystem-extension-manager-service'
import { FilesystemExtensionPackageRepositoryLive } from './adapters/filesystem-extension-package-repository'
import { PiExtensionPackageFetcherLive } from './adapters/pi/pi-extension-package-fetcher'
import { SqliteExtensionLifecycleRepositoryLive } from './adapters/sqlite-extension-lifecycle-repository'
import { SqliteExtensionProjectOverridesRepositoryLive } from './adapters/sqlite-extension-project-overrides-repository'
import { makeAutoBuildingExtensionManager } from './application/extension-auto-build-service'
import {
  ExtensionManagerService,
  ExtensionPackageDiscovery,
} from './ports/extension-manager-service'
import { AppDatabaseLive } from './services/database-service'

const ExtensionLifecycleRepositoryLive = SqliteExtensionLifecycleRepositoryLive.pipe(
  Layer.provide(AppDatabaseLive),
)
const ExtensionProjectOverridesRepositoryLive = SqliteExtensionProjectOverridesRepositoryLive.pipe(
  Layer.provide(AppDatabaseLive),
)

/** Discovery that runs a found package's pending local build before it answers (ADR 0094). */
const AutoBuildingExtensionManagerLive = Layer.effect(
  ExtensionManagerService,
  Effect.gen(function* () {
    const discovery = yield* ExtensionPackageDiscovery
    return yield* makeAutoBuildingExtensionManager(discovery)
  }),
).pipe(
  Layer.provide(
    Layer.mergeAll(
      FilesystemExtensionPackageDiscoveryLive,
      ExtensionLifecycleRepositoryLive,
      ExtensionBuildRunnerLive,
    ),
  ),
)

/**
 * Extension discovery, lifecycle, and project overrides, which decide a Run's extensions, and
 * the installs from npm, git, a zip or a folder that add to them.
 */
export const ExtensionRuntimeSelectionLive = Layer.mergeAll(
  ExtensionLifecycleRepositoryLive,
  ExtensionProjectOverridesRepositoryLive,
  AutoBuildingExtensionManagerLive,
  // The same discovery without the build, for the steps that hold an extension folder's lock.
  FilesystemExtensionPackageDiscoveryLive,
  FilesystemExtensionPanelIconResolverLive,
  FilesystemExtensionPackageRepositoryLive,
  FilesystemExtensionInstallRepositoryLive,
  PiExtensionPackageFetcherLive,
  ExtensionBuildRunnerLive,
  // Browse's extension list (issue #671).
  FilesystemExtensionDirectoryRepositoryLive,
)
