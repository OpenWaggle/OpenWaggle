/**
 * One small JSON file with exactly one writing process. The file is read once, ahead, when it is
 * opened (`ready` resolves then); every change replaces the whole file through a temporary file
 * that is synced to disk before the rename, so a crash leaves either the previous or the next
 * version, never a partial one. A failed write is retried with backoff (Windows antivirus or
 * indexers can hold the file briefly), and {@link UsageStatisticsJsonFile.flush} reports it to
 * callers that must not go on without it. A file that cannot be decoded is logged and replaced by
 * `recover()`, never fatal. Opening the file as its owner deletes temporary files a crash left
 * next to it. Reads and writes go through the platform FileSystem; only the write as the process
 * exits is synchronous (adapters/exit-writes).
 */
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import { replaceFileBeforeExit } from '../adapters/exit-writes/exit-writes'
import { fileText } from '../adapters/platform-file-access'
import { createLogger } from '../logger'
import { runPlatformEffect } from '../platform/platform-services'
import {
  PRIVATE_FILE_MODE,
  writeUsageStatisticsJsonDurably,
} from './usage-statistics-durable-write'
import { failureMessage, isPlatformFailure } from '../platform/platform-file-errors'

const logger = createLogger('usage-statistics')
const DEFAULT_WRITE_DELAY_MS = 250
const MAX_RETRY_DELAY_MS = 60_000
const RETRY_BACKOFF_FACTOR = 2

export interface UsageStatisticsJsonFile<T> {
  /** Resolves once the file was read; `read` gives the initial value with any changes before. */
  readonly ready: Promise<void>
  readonly read: () => T
  readonly update: (change: (current: T) => T) => void
  /**
   * Writes any pending change now and resolves once it is on disk. Rejects when it cannot be
   * written; the change stays pending and is retried later.
   */
  readonly flush: () => Promise<void>
  /**
   * Writes any pending change before the process exits. Logs instead of throwing, and writes
   * nothing while the file has not been read yet, which would replace it unread.
   */
  readonly flushSync: () => void
}

interface LoadInput<T> {
  readonly filePath: string
  readonly label: string
  readonly decode: (value: unknown) => T
  readonly initial: T
  readonly recover: () => T
}

function loadValue<T>(input: LoadInput<T>) {
  return fileText(input.filePath).pipe(
    Effect.map((raw) => {
      try {
        const parsed: unknown = JSON.parse(raw)
        return { value: input.decode(parsed), recovered: false }
      } catch (error) {
        logger.warn('Usage statistics state is corrupt; starting again', {
          file: input.label,
          error: failureMessage(error),
        })
        return { value: input.recover(), recovered: true }
      }
    }),
    Effect.catch((error) => {
      if (isPlatformFailure(error, 'NotFound')) {
        return Effect.succeed({ value: input.initial, recovered: false })
      }
      logger.warn('Usage statistics state is unreadable; starting again', {
        file: input.label,
        error: failureMessage(error),
      })
      return Effect.succeed({ value: input.recover(), recovered: true })
    }),
  )
}

/** Reads a file another process owns. Missing or corrupt files read as `fallback`. */
export function readUsageStatisticsJsonFile<T>(input: {
  readonly filePath: string
  readonly label: string
  readonly decode: (value: unknown) => T
  readonly fallback: T
}) {
  return runPlatformEffect(
    Effect.map(
      loadValue({ ...input, initial: input.fallback, recover: () => input.fallback }),
      (loaded) => loaded.value,
    ),
  )
}

/** Temporary files a crash of this file's owner left behind; only the owner may delete them. */
function removeStaleTemporaryFiles(filePath: string, label: string) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const directory = path.dirname(filePath)
    const prefix = `${path.basename(filePath)}.`
    const names = yield* fs.readDirectory(directory).pipe(Effect.orElseSucceed(() => []))
    const stale = names.filter((name) => name.startsWith(prefix) && name.endsWith('.tmp'))
    yield* Effect.forEach(
      stale,
      (name) =>
        fs.remove(path.join(directory, name), { force: true }).pipe(
          Effect.catch((error) =>
            Effect.sync(() =>
              logger.warn('A stale Usage statistics temporary file could not be removed', {
                file: label,
                error: failureMessage(error),
              }),
            ),
          ),
        ),
      { concurrency: 'unbounded', discard: true },
    )
  })
}

/** Removes temporary files an earlier run of `filePath`'s owner left behind. Owner only. */
export function removeStaleUsageStatisticsTemporaryFiles(filePath: string, label: string) {
  return runPlatformEffect(removeStaleTemporaryFiles(filePath, label))
}

/** Replaces the file synchronously as the process exits; false, logged, when it cannot. */
function writeBeforeExit(filePath: string, temporaryPath: string, text: string, label: string) {
  try {
    replaceFileBeforeExit(filePath, text, { temporaryPath, mode: PRIVATE_FILE_MODE })
    return true
  } catch (error) {
    logger.warn('Usage statistics state could not be saved before exit', {
      file: label,
      error: failureMessage(error),
    })
    return false
  }
}

export function openUsageStatisticsJsonFile<T>(input: {
  readonly filePath: string
  /** Names the file in logs without its path. */
  readonly label: string
  readonly decode: (value: unknown) => T
  /** The value of a file that does not exist yet. */
  readonly initial: T
  /** The value that replaces an unreadable or undecodable file; `initial` when omitted. */
  readonly recover?: () => T
  readonly writeDelayMs?: number
}) {
  const writeDelayMs = input.writeDelayMs ?? DEFAULT_WRITE_DELAY_MS
  let current = input.initial
  let loaded = false
  // Changes made before the file was read, applied again to what it holds once it is.
  const earlyChanges: ((value: T) => T)[] = []
  // Each change gets a version; a write saves the version it serialized.
  let version = 0
  let savedVersion = 0
  let failures = 0
  let timer: ReturnType<typeof setTimeout> | null = null
  const temporaryPath = `${input.filePath}.${process.pid}.tmp`
  const exitTemporaryPath = `${input.filePath}.${process.pid}.exit.tmp`

  const clearTimer = () => {
    if (!timer) return
    clearTimeout(timer)
    timer = null
  }

  const schedule = (delayMs: number) => {
    if (timer) return
    timer = setTimeout(() => {
      timer = null
      void flush().catch(() => undefined)
    }, delayMs)
    timer.unref?.()
  }

  const ready = runPlatformEffect(
    Effect.andThen(
      removeStaleTemporaryFiles(input.filePath, input.label),
      loadValue({ ...input, recover: input.recover ?? (() => input.initial) }),
    ),
  ).then((read) => {
    const value = earlyChanges.reduce((value, change) => change(value), read.value)
    earlyChanges.length = 0
    current = value
    loaded = true
    if (read.recovered || value !== read.value) {
      version += 1
      schedule(writeDelayMs)
    }
  })
  let writing: Promise<void> = ready

  const writeCurrent = async () => {
    if (savedVersion >= version) return
    const writtenVersion = version
    try {
      await runPlatformEffect(
        writeUsageStatisticsJsonDurably({
          filePath: input.filePath,
          temporaryPath,
          serialized: JSON.stringify(current),
          stillCurrent: () => savedVersion < writtenVersion,
        }),
      )
      savedVersion = Math.max(savedVersion, writtenVersion)
      failures = 0
    } catch (error) {
      failures += 1
      logger.warn('Usage statistics state could not be saved; retrying', {
        file: input.label,
        error: failureMessage(error),
        failures,
      })
      schedule(Math.min(writeDelayMs * RETRY_BACKOFF_FACTOR ** failures, MAX_RETRY_DELAY_MS))
      throw error
    }
  }

  function flush() {
    clearTimer()
    writing = writing.catch(() => undefined).then(writeCurrent)
    return writing
  }

  const flushSync = () => {
    clearTimer()
    if (!loaded) {
      logger.warn('Usage statistics state was not read yet; not saving it before exit', {
        file: input.label,
      })
      return
    }
    if (savedVersion >= version) return
    const writtenVersion = version
    if (writeBeforeExit(input.filePath, exitTemporaryPath, JSON.stringify(current), input.label)) {
      savedVersion = Math.max(savedVersion, writtenVersion)
    }
  }

  return {
    ready,
    read: () => current,
    update: (change) => {
      const next = change(current)
      if (!loaded) {
        // Applied again to what the file holds once it is read, whatever it does to `initial`.
        earlyChanges.push(change)
        current = next
        return
      }
      if (next === current) return
      current = next
      version += 1
      schedule(writeDelayMs)
    },
    flush,
    flushSync,
  } satisfies UsageStatisticsJsonFile<T>
}
