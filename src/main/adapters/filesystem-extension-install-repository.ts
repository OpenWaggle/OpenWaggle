import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import { appPaths } from '../host-shell/app-paths'
import type { ExtensionPackageScope } from '../extensions/types'
import {
  ExtensionInstallRepository,
  type ExtensionInstallTarget,
} from '../ports/extension-install-repository'
import { runPlatformEffect } from '../platform/platform-services'
import { getGlobalExtensionRoot } from './extensions/extension-paths'
import {
  readExtensionInstallRecords,
  writeExtensionInstallRecord,
} from './extensions/install-records'
import {
  extensionPackagePath,
  installStagingPath,
  installStagingRoot,
} from './extensions/package-install'
import { removeInstalledExtensionPackage } from './extensions/installed-package-removal'
import {
  placeExtensionPackage,
  readStagedExtensionPackage,
  resolveLocalExtensionSource,
  unpackExtensionZip,
} from './extensions/source-install'

const STAGING_ID = 'source'
const STAGING_LABEL = 'fetch'

function asError(error: unknown) {
  return error instanceof Error ? error : new Error(String(error))
}

function attempt<A>(run: () => Promise<A>) {
  return Effect.tryPromise({ try: run, catch: asError })
}

export function makeFilesystemExtensionInstallRepository(globalRootPath: string) {
  const paths = (target: ExtensionInstallTarget) =>
    extensionPackagePath({ ...target, globalRootPath })
  const rootPathOf = (scope: ExtensionPackageScope) =>
    extensionPackagePath({ scope, extensionId: STAGING_ID, globalRootPath }).rootPath

  return ExtensionInstallRepository.of({
    withStagingDirectory: (scope, use) =>
      Effect.acquireUseRelease(
        attempt(async () => {
          const stagingDirectory = installStagingPath({
            stagingRoot: installStagingRoot(rootPathOf(scope)),
            extensionId: STAGING_ID,
            label: STAGING_LABEL,
          })
          await runPlatformEffect(
            FileSystem.FileSystem.use((fs) =>
              fs.makeDirectory(stagingDirectory, { recursive: true }),
            ),
          )
          return stagingDirectory
        }),
        use,
        (stagingDirectory) =>
          Effect.ignore(
            attempt(() =>
              runPlatformEffect(
                FileSystem.FileSystem.use((fs) =>
                  fs.remove(stagingDirectory, { recursive: true, force: true }),
                ),
              ),
            ),
          ),
      ),
    resolveLocalSource: (input) => attempt(() => resolveLocalExtensionSource(input)),
    unpackZip: (input) => attempt(() => unpackExtensionZip(input)),
    readPackage: (input) => attempt(() => readStagedExtensionPackage(input)),
    packageDirectoryExists: (target) =>
      attempt(() =>
        runPlatformEffect(FileSystem.FileSystem.use((fs) => fs.exists(paths(target).packagePath))),
      ),
    placePackage: (input) =>
      attempt(() => {
        const { rootPath, packagePath } = paths(input)
        return placeExtensionPackage({
          rootPath,
          packagePath,
          extensionId: input.extensionId,
          packageRoot: input.packageRoot,
          hoistedDependenciesRoot: input.hoistedDependenciesRoot,
        })
      }),
    removePackage: (target) =>
      attempt(() => {
        const { rootPath, packagePath } = paths(target)
        return removeInstalledExtensionPackage({
          rootPath,
          packagePath,
          extensionId: target.extensionId,
        })
      }),
    listRecords: (scope) => attempt(() => readExtensionInstallRecords(rootPathOf(scope))),
    saveRecord: (input) =>
      attempt(() =>
        writeExtensionInstallRecord({
          rootPath: paths(input).rootPath,
          extensionId: input.extensionId,
          record: input.record,
        }),
      ),
  })
}

/**
 * Resolves userData when the layer is built, never when the module loads: Electron creates the
 * default userData folder on its first lookup, which would precede OPENWAGGLE_USER_DATA_DIR.
 */
export const FilesystemExtensionInstallRepositoryLive = Layer.effect(
  ExtensionInstallRepository,
  Effect.sync(() =>
    makeFilesystemExtensionInstallRepository(getGlobalExtensionRoot(appPaths.userData())),
  ),
)
