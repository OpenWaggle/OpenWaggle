import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import { Effect, Layer } from 'effect'
import { appPaths } from '../host-shell/app-paths'
import { ExtensionDiscoveryError } from '../errors'
import { ExtensionManagerService } from '../ports/extension-manager-service'
import { discoverExtensionPackages } from './extensions/discovery'
import { getGlobalExtensionRoot } from './extensions/extension-paths'

/** Filesystem-backed extension package discovery. */
export const FilesystemExtensionPackageDiscoveryLive = Layer.succeed(
  ExtensionManagerService,
  ExtensionManagerService.of({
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
