import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import { Effect, Layer } from 'effect'
import { appPaths } from '../host-shell/app-paths'
import { ExtensionDiscoveryError } from '../errors'
import { ExtensionPackageDiscovery } from '../ports/extension-manager-service'
import { discoverExtensionPackages } from './extensions/discovery'
import { getGlobalExtensionRoot } from './extensions/extension-paths'

/**
 * Filesystem-backed extension package discovery, with no build. The auto-building
 * `ExtensionManagerService` wraps it (runtime-extension-selection.ts).
 */
export const FilesystemExtensionPackageDiscoveryLive = Layer.succeed(
  ExtensionPackageDiscovery,
  ExtensionPackageDiscovery.of({
    listPackages: (input) =>
      Effect.tryPromise({
        try: () =>
          discoverExtensionPackages({
            projectPath: input.projectPath ?? null,
            globalRootPath: getGlobalExtensionRoot(appPaths.userData()),
            hostSdkVersion: OPENWAGGLE_EXTENSION.SDK_VERSION,
          }),
        catch: (cause) => new ExtensionDiscoveryError({ operation: 'list-packages', cause }),
      }),
  }),
)
