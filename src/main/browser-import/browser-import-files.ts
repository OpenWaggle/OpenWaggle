/** The file reads browser import discovery makes, on the platform FileSystem. */
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import { BROWSER_IMPORT_LIMITS } from '@shared/types/browser-import'
import { platformPath, runPlatformEffect } from '../platform/platform-services'
import { isSafeBrowserProfileDirectory } from './browser-import-source-definitions'

/** Chromium's `Local State` text: null when it cannot be read, `too-large` past its bound. */
export function readLocalState(root: string) {
  return runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const localStatePath = platformPath().join(root, 'Local State')
      const localStateStat = yield* fs.stat(localStatePath)
      if (Number(localStateStat.size) > BROWSER_IMPORT_LIMITS.LOCAL_STATE_BYTES) {
        return 'too-large' as const
      }
      return yield* fs.readFileString(localStatePath, 'utf8')
    }).pipe(Effect.orElseSucceed(() => null)),
  )
}

export function scanDirectories(root: string) {
  return runPlatformEffect(
    FileSystem.FileSystem.use((fs) => fs.readDirectoryEntries(root)).pipe(
      Effect.map((entries) =>
        entries
          .filter(
            (entry) => entry.type === 'Directory' && isSafeBrowserProfileDirectory(entry.name),
          )
          .slice(0, BROWSER_IMPORT_LIMITS.SOURCE_PROFILES)
          .map((entry) => ({ directory: entry.name, name: entry.name })),
      ),
      Effect.orElseSucceed(() => []),
    ),
  )
}

/** A file's text, or null when it cannot be read. */
export function readTextOrNull(filePath: string) {
  return runPlatformEffect(
    FileSystem.FileSystem.use((fs) => fs.readFileString(filePath, 'utf8')).pipe(
      Effect.orElseSucceed(() => null),
    ),
  )
}

/** Where Chromium's `SingletonLock` link points: null without one, undefined when unreadable. */
export function readSingletonLock(root: string) {
  return runPlatformEffect(
    FileSystem.FileSystem.use((fs) => fs.readLink(platformPath().join(root, 'SingletonLock'))).pipe(
      Effect.catch((error) => Effect.succeed(error.reason._tag === 'NotFound' ? null : undefined)),
    ),
  )
}

/** Whether `filePath` can be reached, or the failure that says why not. */
export function accessFailure(filePath: string) {
  return FileSystem.FileSystem.use((fs) => fs.access(filePath)).pipe(
    Effect.as(undefined),
    Effect.catch((error) => Effect.succeed(error)),
  )
}
