import type { Logger } from '@shared/types/logger'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import { realPathAsStored } from '../adapters/filesystem/real-path-as-stored'
import { createLogger } from '../logger'
import { platformPath, runPlatformEffect } from '../platform/platform-services'
import type { DiscoveredExtensionPackage } from './types'

const defaultLogger = createLogger('extension-trusted-main')

/** `OPENWAGGLE_AUTOMATION_TRUSTED_MAIN` separates its folders with commas. */
const LISTED_FOLDER_SEPARATOR = ','

/** The real path of an existing folder, or null when there is no folder there. */
function realFolder(folder: string) {
  return runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const info = yield* fs.stat(folder)
      if (info.type !== 'Directory') return null
      return yield* realPathAsStored(folder)
    }).pipe(Effect.orElseSucceed(() => null)),
  )
}

/** The real paths of the listed folders; a relative path or a missing folder is left out, loudly. */
async function listedRealFolders(listedFolders: string, logger: Pick<Logger, 'warn'>) {
  const absolute = listedFolders
    .split(LISTED_FOLDER_SEPARATOR)
    .map((entry) => entry.trim())
    .filter((folder) => {
      if (folder === '') return false
      if (platformPath().isAbsolute(folder)) return true
      logger.warn('Ignored a relative folder in OPENWAGGLE_AUTOMATION_TRUSTED_MAIN', { folder })
      return false
    })
  const resolved = await Promise.all(
    absolute.map(async (folder) => ({ folder, real: await realFolder(folder) })),
  )
  const folders: string[] = []
  for (const { folder, real } of resolved) {
    if (real === null) {
      logger.warn('Ignored a missing folder in OPENWAGGLE_AUTOMATION_TRUSTED_MAIN', { folder })
      continue
    }
    folders.push(real)
  }
  return folders
}

/**
 * The hidden QA exception to "automation never runs `trusted.main`" (ADR 0101): the folder in
 * `OPENWAGGLE_AUTOMATION_TRUSTED_MAIN` that the package was installed from as a folder install
 * and runs from, compared by real path, or null when it may not run. A packaged build (the
 * desktop app, the standalone Host) ignores the variable. The caller checks automation itself.
 */
export async function trustedMainAutomationFolder(input: {
  readonly extensionPackage: DiscoveredExtensionPackage
  /** `OPENWAGGLE_AUTOMATION_TRUSTED_MAIN`: absolute folders separated by commas. */
  readonly listedFolders: string | undefined
  readonly isPackaged: () => boolean
  readonly logger?: Pick<Logger, 'warn'>
}) {
  const logger = input.logger ?? defaultLogger
  if (input.listedFolders === undefined || input.listedFolders.trim() === '') return null
  if (input.isPackaged()) {
    logger.warn('Ignored OPENWAGGLE_AUTOMATION_TRUSTED_MAIN in a packaged build')
    return null
  }
  const { extensionPackage } = input
  const installSource = extensionPackage.installSource
  // A project's own install record ships with its repository, so only a global install qualifies.
  if (extensionPackage.scope.kind !== 'global') return null
  if (installSource?.kind !== 'folder' || extensionPackage.linkedFolder !== true) return null
  const folders = await listedRealFolders(input.listedFolders, logger)
  if (folders.length === 0) return null
  const [source, packagePath] = await Promise.all([
    realFolder(installSource.source),
    realFolder(extensionPackage.packagePath),
  ])
  // The code that runs must be the listed folder's own: a record whose source and run path
  // differ is not that folder's install.
  if (source === null || packagePath !== source) return null
  const folder = folders.find((listed) => listed === source) ?? null
  if (folder !== null) {
    logger.warn('Hidden QA runs a trusted main extension from a listed folder', {
      extensionId: extensionPackage.id,
      folder,
    })
  }
  return folder
}
