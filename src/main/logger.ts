import { TIME_UNIT, LOG_RETENTION } from '@shared/constants/time'
import type { LogLevel } from '@shared/types/logger'
import { loggerMethods } from '@shared/utils/logger-methods'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Option from 'effect/Option'
import * as Path from 'effect/Path'
import { logLevel as configuredLogLevel } from './env'
import { platformPath, runPlatformEffect } from './platform/platform-services'

const ISO_TIME_START = 11
const SLICE_ARG_2_VALUE_10 = 10
const FILE_LOGGER_FALLBACK_PREFIX = '[file-logger]'

const LOG_LEVEL_PRIORITIES: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
}

interface LogEntry {
  /** When the line was logged, as `toISOString()`: the file write happens later (#357). */
  readonly at: string
  readonly namespace: string
  readonly level: LogLevel
  readonly message: string
  readonly data?: object
}

function safeSerialize(data: object) {
  try {
    return JSON.stringify(data)
  } catch {
    return '[unserializable data]'
  }
}

/**
 * `HH:mm:ss.mmmZ`: UTC, as the date in the log file's name is. The `Z` says so; without it a
 * reader in another zone took the times for local ones (#357).
 */
function lineTimestamp(entry: LogEntry) {
  return entry.at.slice(ISO_TIME_START)
}

/** The UTC day a line belongs to, `YYYY-MM-DD`, which names its file. */
function lineDate(entry: LogEntry) {
  return entry.at.slice(0, SLICE_ARG_2_VALUE_10)
}

function formatLine(entry: LogEntry) {
  const ts = lineTimestamp(entry)
  if (entry.data && Object.keys(entry.data).length > 0) {
    return `${ts} [${entry.namespace}] ${entry.message} ${safeSerialize(entry.data)}`
  }
  return `${ts} [${entry.namespace}] ${entry.message}`
}

function isLevelEnabled(level: LogLevel) {
  return LOG_LEVEL_PRIORITIES[level] >= LOG_LEVEL_PRIORITIES[configuredLogLevel]
}

function writeToConsole(entry: LogEntry) {
  const ts = lineTimestamp(entry)
  const prefix = `${ts} [${entry.namespace}] ${entry.message}`
  const consoleMethod = {
    debug: console.debug,
    info: console.info,
    warn: console.warn,
    error: console.error,
  }[entry.level]

  if (entry.data && Object.keys(entry.data).length > 0) {
    consoleMethod(prefix, entry.data)
    return
  }

  consoleMethod(prefix)
}

function reportFileLoggerFailure(message: string, error: unknown) {
  const errorMessage = error instanceof Error ? error.message : String(error)
  try {
    process.stderr.write(`${FILE_LOGGER_FALLBACK_PREFIX} ${message}: ${errorMessage}\n`)
  } catch {
    // Ignore stderr failures to keep logging side effects non-fatal.
  }
}

// --- File writer (injected logsDir, async buffered writes) ---

const DEFAULT_LOG_FILE_STEM = 'openwaggle'
/** The detached Session Host's log file stem, beside the GUI's `openwaggle-YYYY-MM-DD.log`. */
export const SESSION_HOST_LOG_FILE_STEM = 'openwaggle-host'

class FileWriter {
  private logsDir: string | null = null
  private fileStem = DEFAULT_LOG_FILE_STEM
  private currentDate: string | null = null
  private currentPath: string | null = null
  private buffer: LogEntry[] = []
  private flushScheduled = false

  async init(logsDir: string, fileStem = DEFAULT_LOG_FILE_STEM) {
    try {
      await runPlatformEffect(
        Effect.flatMap(FileSystem.FileSystem, (fs) =>
          fs.makeDirectory(logsDir, { recursive: true }),
        ),
      )
      this.logsDir = logsDir
      this.fileStem = fileStem
      this.currentDate = null
      this.currentPath = null
      this.ensureDatePath()
      await this.pruneOldLogs()
    } catch (error) {
      reportFileLoggerFailure('failed to initialize log directory', error)
    }
  }

  write(entry: LogEntry) {
    if (!this.logsDir) return
    this.buffer.push(entry)
    if (!this.flushScheduled) {
      this.flushScheduled = true
      process.nextTick(() => this.flush())
    }
  }

  getLogFilePath() {
    // A writer that has not logged since midnight would otherwise name yesterday's file.
    if (this.logsDir) this.ensureDatePath()
    return this.currentPath ?? ''
  }

  private ensureDatePath() {
    const dateStr = new Date().toISOString().slice(0, SLICE_ARG_2_VALUE_10) // YYYY-MM-DD
    if (dateStr === this.currentDate) return
    this.currentDate = dateStr
    this.currentPath = this.pathForDate(dateStr)
  }

  private pathForDate(dateStr: string) {
    return platformPath().join(this.logsDir ?? '', `${this.fileStem}-${dateStr}.log`)
  }

  /**
   * A batch is written on the next tick, which can be after midnight UTC. Each line goes to the
   * file of the day it was logged, so a 23:59:59.999Z line never lands in the next day's file.
   */
  private batchesByDate(entries: readonly LogEntry[]) {
    const batches = new Map<string, string[]>()
    for (const entry of entries) {
      const lines = batches.get(lineDate(entry)) ?? []
      lines.push(formatLine(entry))
      batches.set(lineDate(entry), lines)
    }
    return [...batches].map(([date, lines]) => ({
      target: this.pathForDate(date),
      batch: `${lines.join('\n')}\n`,
    }))
  }

  private pendingWrite: Promise<void> = Promise.resolve()

  private flush() {
    this.flushScheduled = false
    if (this.buffer.length === 0) return
    if (!this.logsDir) return
    this.ensureDatePath()
    for (const { target, batch } of this.batchesByDate(this.buffer.splice(0))) {
      // Chained so a drain awaits every batch written so far, in order.
      this.pendingWrite = this.pendingWrite.then(() =>
        runPlatformEffect(
          Effect.flatMap(FileSystem.FileSystem, (fs) =>
            fs.writeFileString(target, batch, { flag: 'a' }),
          ).pipe(
            Effect.catch((error) =>
              Effect.sync(() => reportFileLoggerFailure('failed to append log batch', error)),
            ),
          ),
        ),
      )
    }
  }

  /** Writes everything buffered so far; awaited before a process exits (ADR 0037). */
  async drain() {
    this.flush()
    await this.pendingWrite
  }

  private async pruneOldLogs() {
    if (!this.logsDir) return
    const logsDir = this.logsDir
    const fileStem = this.fileStem
    const cutoff =
      Date.now() -
      LOG_RETENTION.DAYS *
        TIME_UNIT.HOURS_PER_DAY *
        TIME_UNIT.SECONDS_PER_MINUTE *
        TIME_UNIT.SECONDS_PER_MINUTE *
        TIME_UNIT.MILLISECONDS_PER_SECOND
    await runPlatformEffect(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const path = yield* Path.Path
        const entries = yield* fs.readDirectory(logsDir)
        // Each file on its own: one that cannot be read or removed keeps the others' pruning.
        yield* Effect.forEach(
          entries.filter((entry) => entry.startsWith(`${fileStem}-`) && entry.endsWith('.log')),
          (entry) => Effect.ignore(removeIfOlderThan(path.join(logsDir, entry), cutoff)),
          { concurrency: 'unbounded', discard: true },
        )
      }).pipe(
        Effect.catch((error) =>
          Effect.sync(() => reportFileLoggerFailure('failed to prune old log files', error)),
        ),
      ),
    )
  }
}

function removeIfOlderThan(filePath: string, cutoff: number) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const info = yield* fs.stat(filePath)
    const modifiedAt = Option.getOrElse(
      Option.map(info.mtime, (date) => date.getTime()),
      () => 0,
    )
    if (modifiedAt < cutoff) yield* fs.remove(filePath)
  })
}

const fileWriter = new FileWriter()

/**
 * Call once from index.ts after app.whenReady() to enable file logging.
 * Returns a promise that resolves when directory creation and log pruning complete.
 * Callers may ignore the return value for fire-and-forget initialization.
 */
export function initFileLogger(logsDir: string, fileStem?: string) {
  return fileWriter.init(logsDir, fileStem)
}

/** The Session Host log written on the same day, beside a GUI log file. */
export function sessionHostLogPathFor(guiLogPath: string) {
  const path = platformPath()
  const name = path.basename(guiLogPath)
  return path.join(
    path.dirname(guiLogPath),
    name.replace(`${DEFAULT_LOG_FILE_STEM}-`, `${SESSION_HOST_LOG_FILE_STEM}-`),
  )
}

/** Flushes buffered log lines to the file before a process exits. */
export function drainFileLogger() {
  return fileWriter.drain()
}

export function getLogFilePath() {
  return fileWriter.getLogFilePath()
}

export function createLogger(namespace: string) {
  const log = (level: LogLevel, message: string, data?: object) => {
    if (!isLevelEnabled(level)) {
      return
    }

    const entry: LogEntry = {
      at: new Date().toISOString(),
      namespace,
      level,
      message,
      ...(data === undefined ? {} : { data }),
    }
    writeToConsole(entry)
    fileWriter.write(entry)
  }

  return loggerMethods(log, isLevelEnabled)
}
