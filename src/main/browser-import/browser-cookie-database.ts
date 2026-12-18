import { backup, DatabaseSync } from 'node:sqlite'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import { BROWSER_IMPORT_LIMITS } from '@shared/types/browser-import'
import { platformPath, runPlatformEffect } from '../platform/platform-services'
import { BrowserImportError } from './browser-import-errors'

const SNAPSHOT_PREFIX = 'openwaggle-browser-import-'

/** Checks the store's size and makes the private folder its snapshot goes in, in one run. */
function prepareSnapshotFolder(databasePath: string) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const databaseStat = yield* fs
      .stat(databasePath)
      .pipe(
        Effect.mapError(
          (cause) =>
            new BrowserImportError(
              'read-failed',
              'The browser cookie store could not be read.',
              cause,
            ),
        ),
      )
    if (
      databaseStat.type !== 'File' ||
      Number(databaseStat.size) > BROWSER_IMPORT_LIMITS.DATABASE_BYTES
    ) {
      return yield* Effect.fail(
        new BrowserImportError(
          'resource-limit',
          `The browser cookie store exceeds the ${String(BROWSER_IMPORT_LIMITS.DATABASE_BYTES)} byte import limit.`,
        ),
      )
    }
    return yield* fs.makeTempDirectory({ prefix: SNAPSHOT_PREFIX })
  })
}

export async function withCookieDatabaseSnapshot<T>(
  databasePath: string,
  read: (database: DatabaseSync) => T | Promise<T>,
) {
  const tempDirectory = await runPlatformEffect(prepareSnapshotFolder(databasePath))
  const snapshotPath = platformPath().join(tempDirectory, 'cookies.sqlite')
  let source: DatabaseSync | undefined
  let snapshot: DatabaseSync | undefined
  try {
    source = new DatabaseSync(databasePath, { readOnly: true })
    await backup(source, snapshotPath)
    source.close()
    source = undefined
    snapshot = new DatabaseSync(snapshotPath, { readOnly: true })
    return await read(snapshot)
  } catch (cause) {
    if (cause instanceof BrowserImportError) throw cause
    throw new BrowserImportError(
      'read-failed',
      'The browser cookie store could not be read.',
      cause,
    )
  } finally {
    snapshot?.close()
    source?.close()
    await runPlatformEffect(
      FileSystem.FileSystem.use((fs) => fs.remove(tempDirectory, { force: true, recursive: true })),
    )
  }
}

export function numberColumn(row: Record<string, unknown>, key: string) {
  const value = row[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

export function stringColumn(row: Record<string, unknown>, key: string) {
  const value = row[key]
  return typeof value === 'string' ? value : undefined
}

export function bytesColumn(row: Record<string, unknown>, key: string) {
  const value = row[key]
  return value instanceof Uint8Array ? value : undefined
}
