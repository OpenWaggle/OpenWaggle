/**
 * The `usageStatisticsEnabled` Setting as the Session Host last loaded it, kept in a small file so
 * a process that cannot load Settings can still honour the person's choice (issue #446).
 *
 * Error reports wait for Settings, because an unknown Setting counts as off. Settings come from the
 * Session Host, so a Host that does not start would otherwise also drop the report saying why. The
 * Host, the only process that owns Settings and the only writer, saves the Setting here each time
 * it loads or changes; a GUI or Host that fails before Settings load reads it. An install whose
 * Session Host never kept a store has never stored the Setting either, so its default applies.
 * A file that is missing, unreadable or corrupt on an install that does have a store is unknown,
 * and unknown stays off.
 */
import * as FileSystem from 'effect/FileSystem'
import { decodeUnknownOrThrow, Schema } from '@shared/schema'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { removeFileBeforeExit, replaceFileBeforeExit } from '../adapters/exit-writes/exit-writes'
import { pathExists } from '../adapters/platform-file-access'
import { createLogger } from '../logger'
import { legacySessionDatabasePath, sessionHostDatabasePath } from '../boot/session-host-layout'
import { onAuthoritativeSettingsChange } from '../store/authoritative-settings'
import { USAGE_STATISTICS_DIRECTORY_NAME } from './usage-statistics-directory'
import {
  PRIVATE_FILE_MODE,
  writeUsageStatisticsJsonDurably,
} from './usage-statistics-durable-write'
import {
  readUsageStatisticsJsonFile,
  removeStaleUsageStatisticsTemporaryFiles,
} from './usage-statistics-json-file'
import { platformPath, runPlatformEffect } from '../platform/platform-services'
import { failureMessage } from '../platform/platform-file-errors'

export const LAST_KNOWN_SETTING_FILE_NAME = 'last-known-setting.json'

const RETRY_BASE_DELAY_MS = 1_000
const MAX_RETRY_DELAY_MS = 60_000
const RETRY_BACKOFF_FACTOR = 2

const logger = createLogger('usage-statistics')

const lastKnownSettingSchema = Schema.Struct({ usageStatisticsEnabled: Schema.Boolean })

function decodeLastKnownSetting(value: unknown) {
  return decodeUnknownOrThrow(lastKnownSettingSchema, value).usageStatisticsEnabled
}

export function lastKnownSettingPath(userDataDirectory: string) {
  const path = platformPath()
  return path.join(userDataDirectory, USAGE_STATISTICS_DIRECTORY_NAME, LAST_KNOWN_SETTING_FILE_NAME)
}

/** The saved Setting; `null` when the file is missing, unreadable or corrupt. */
function readSaved(filePath: string) {
  return readUsageStatisticsJsonFile({
    filePath,
    label: LAST_KNOWN_SETTING_FILE_NAME,
    decode: decodeLastKnownSetting,
    fallback: null,
  })
}

function serialized(usageStatisticsEnabled: boolean) {
  return JSON.stringify({ usageStatisticsEnabled })
}

async function removeStaleOn(filePath: string) {
  try {
    await runPlatformEffect(FileSystem.FileSystem.use((fs) => fs.remove(filePath, { force: true })))
  } catch (error) {
    logger.warn('A stale Usage statistics Setting could not be removed', {
      file: LAST_KNOWN_SETTING_FILE_NAME,
      error: failureMessage(error),
    })
  }
}

/**
 * Session Host only: saves the Setting each time the Host's authoritative Settings load or change.
 * Saves run one at a time, in order, so no earlier one can land after a later one. When a value
 * cannot be saved, for example while antivirus holds the file, an "off" still removes an earlier
 * "on" (no file on an install with a store is unknown, which is off), and the save is retried
 * with backoff, and once more, synchronously, when the process exits. Returns the function that
 * stops it.
 */
export function recordLastKnownUsageStatisticsSetting(userDataDirectory: string) {
  const filePath = lastKnownSettingPath(userDataDirectory)
  const temporaryPath = `${filePath}.${process.pid}.sync.tmp`
  let saved: boolean | null = null
  let wanted: boolean | undefined
  let failures = 0
  let retry: ReturnType<typeof setTimeout> | undefined
  // Stale temporary files go first, so no save of this process is removed with them.
  let saving = removeStaleUsageStatisticsTemporaryFiles(filePath, LAST_KNOWN_SETTING_FILE_NAME)
    .then(() => readSaved(filePath))
    .then((value) => {
      saved = value
    })

  const save = async () => {
    if (wanted === undefined || saved === wanted) return
    const value = wanted
    try {
      await runPlatformEffect(
        writeUsageStatisticsJsonDurably({
          filePath,
          temporaryPath,
          serialized: serialized(value),
          stillCurrent: () => true,
        }),
      )
    } catch (error) {
      logger.warn('The Usage statistics Setting could not be saved; retrying', {
        file: LAST_KNOWN_SETTING_FILE_NAME,
        error: failureMessage(error),
      })
    }
    saved = await readSaved(filePath)
    if (saved === wanted) {
      failures = 0
      return
    }
    if (!wanted && saved === true) {
      await removeStaleOn(filePath)
      saved = await readSaved(filePath)
    }
    failures += 1
    const delay = RETRY_BASE_DELAY_MS * RETRY_BACKOFF_FACTOR ** failures
    retry = setTimeout(persist, Math.min(delay, MAX_RETRY_DELAY_MS))
    retry.unref?.()
  }

  function persist() {
    if (retry) clearTimeout(retry)
    retry = undefined
    saving = saving.then(save, save)
  }

  /** The process is exiting and cannot wait: the Setting not saved yet is written synchronously. */
  const persistBeforeExit = () => {
    if (retry) clearTimeout(retry)
    retry = undefined
    if (wanted === undefined || saved === wanted) return
    try {
      replaceFileBeforeExit(filePath, serialized(wanted), {
        temporaryPath,
        mode: PRIVATE_FILE_MODE,
      })
    } catch (error) {
      logger.warn('The Usage statistics Setting could not be saved before exit', {
        file: LAST_KNOWN_SETTING_FILE_NAME,
        error: failureMessage(error),
      })
      // An "on" that may still be there must not outlive an "off".
      if (!wanted) removeFileBeforeExit(filePath)
    }
  }

  process.once('exit', persistBeforeExit)
  const unsubscribe = onAuthoritativeSettingsChange((settings) => {
    if (!settings) return
    wanted = settings.usageStatisticsEnabled
    persist()
  })
  return () => {
    unsubscribe()
    if (retry) clearTimeout(retry)
    process.off('exit', persistBeforeExit)
  }
}

function existsOnDisk(target: string) {
  return runPlatformEffect(pathExists(target))
}

/**
 * The Setting to act on in a process that could not load Settings: the value the Session Host last
 * saved, the default on an install that never kept a Session Host store, or `undefined` (off).
 */
export async function usageStatisticsSettingWithoutSettings(
  userDataDirectory: string,
  exists: (target: string) => Promise<boolean> = existsOnDisk,
) {
  const saved = await readSaved(lastKnownSettingPath(userDataDirectory))
  if (saved !== null) return saved
  const stores = await Promise.all([
    exists(sessionHostDatabasePath(userDataDirectory)),
    exists(legacySessionDatabasePath(userDataDirectory)),
  ])
  return stores.some(Boolean) ? undefined : DEFAULT_SETTINGS.usageStatisticsEnabled
}
