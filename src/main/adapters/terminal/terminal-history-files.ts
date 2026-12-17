import {
  TERMINAL_KEY_SEPARATOR,
  type TerminalKey,
  type TerminalOwnerKey,
} from '@shared/types/terminal'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import type { PlatformError } from 'effect/PlatformError'
import { platformPath, runPlatformEffect } from '../../platform/platform-services'
import { sha256 } from '../platform/hashing'

const HISTORY_DIRECTORY_MODE = 0o700
const HISTORY_FILE_MODE = 0o600

export const TERMINAL_HISTORY_LOG_EXTENSION = '.log'
export const TERMINAL_HISTORY_METADATA_EXTENSION = '.meta'
export const TERMINAL_HISTORY_WORKING_DIRECTORY_EXTENSION = '.cwd'
export const TERMINAL_HISTORY_CURSOR_EXTENSION = '.cursor'

export interface HistoryFiles {
  readonly baseName: string
  readonly logFile: string
  readonly metadataFile: string
  readonly workingDirectoryFile: string
  readonly cursorFile: string
}

export interface TerminalHistoryWorkingDirectoryEntry {
  readonly key: TerminalKey
  readonly cwd: string
  readonly files: HistoryFiles
}

export interface TerminalHistoryFiles {
  appendPrivate(file: string, content: string): Promise<void>
  describe(key: TerminalKey): HistoryFiles
  ensureDirectory(): Promise<void>
  ensureMetadata(key: TerminalKey): Promise<HistoryFiles>
  ensureWorkingDirectory(key: TerminalKey, cwd: string): Promise<HistoryFiles>
  exists(file: string): Promise<boolean>
  listOwnerEntries(ownerKey: TerminalOwnerKey): Promise<readonly string[]>
  listWorkingDirectories(): Promise<readonly TerminalHistoryWorkingDirectoryEntry[]>
  makePrivate(file: string): Promise<void>
  pathForEntry(entry: string): string
  read(file: string): Promise<string>
  readIfPresent(file: string): Promise<string | null>
  remove(files: readonly string[]): Promise<void>
  rename(from: string, to: string): Promise<void>
  writePrivate(file: string, content: string): Promise<void>
  writePrivateAtomically(file: string, content: string): Promise<void>
}

const digest = (value: string) => sha256(value, 'base64url')

export const ownerKeyFromTerminalKey = (key: TerminalKey) => {
  const separator = key.lastIndexOf(TERMINAL_KEY_SEPARATOR)
  return separator === -1 ? key : key.slice(0, separator)
}

export const terminalIdForOwner = (key: TerminalKey, ownerKey: TerminalOwnerKey) => {
  const prefix = `${ownerKey}${TERMINAL_KEY_SEPARATOR}`
  return key.startsWith(prefix) ? key.slice(prefix.length) : null
}

const isNotFound = (error: PlatformError) => error.reason._tag === 'NotFound'

/** `effect`, with a missing path answered by `fallback` and any other failure kept. */
const whenNotFound = <A, B>(
  effect: Effect.Effect<A, PlatformError, FileSystem.FileSystem>,
  fallback: B,
) =>
  effect.pipe(
    Effect.catch((error) => (isNotFound(error) ? Effect.succeed(fallback) : Effect.fail(error))),
  )

/** Runs `use` with the installed file system, from the Promise methods this module exports. */
const withFiles = <A, E>(
  use: (fs: FileSystem.FileSystem) => Effect.Effect<A, E, FileSystem.FileSystem>,
) =>
  runPlatformEffect(
    Effect.gen(function* () {
      return yield* use(yield* FileSystem.FileSystem)
    }),
  )

const readIfPresentEffect = (fs: FileSystem.FileSystem, file: string) =>
  whenNotFound<string | null, null>(fs.readFileString(file, 'utf8'), null)

const chmodPrivate = (fs: FileSystem.FileSystem, file: string) =>
  Effect.ignore(fs.chmod(file, HISTORY_FILE_MODE))

const writePrivateEffect = (fs: FileSystem.FileSystem, file: string, content: string) =>
  fs
    .writeFileString(file, content, { mode: HISTORY_FILE_MODE })
    .pipe(Effect.andThen(chmodPrivate(fs, file)))

function readIfPresent(file: string) {
  return withFiles((fs) => readIfPresentEffect(fs, file))
}

function exists(file: string) {
  return withFiles((fs) => whenNotFound(Effect.as(fs.stat(file), true), false))
}

function writePrivate(file: string, content: string) {
  return withFiles((fs) => writePrivateEffect(fs, file, content))
}

function writePrivateAtomically(file: string, content: string) {
  const temporary = `${file}.${globalThis.crypto.randomUUID()}.tmp`
  return withFiles((fs) =>
    fs.writeFileString(temporary, content, { flag: 'wx', mode: HISTORY_FILE_MODE }).pipe(
      Effect.andThen(fs.rename(temporary, file)),
      Effect.onExit(() => fs.remove(temporary, { force: true })),
    ),
  )
}

function appendPrivate(file: string, content: string) {
  return withFiles((fs) =>
    fs
      .writeFileString(file, content, { flag: 'a', mode: HISTORY_FILE_MODE })
      .pipe(Effect.andThen(chmodPrivate(fs, file))),
  )
}

function describeHistoryFiles(logsDir: string, key: TerminalKey) {
  const path = platformPath()
  const baseName = `${digest(ownerKeyFromTerminalKey(key))}.${digest(key)}`
  return {
    baseName,
    logFile: path.join(logsDir, `${baseName}${TERMINAL_HISTORY_LOG_EXTENSION}`),
    metadataFile: path.join(logsDir, `${baseName}${TERMINAL_HISTORY_METADATA_EXTENSION}`),
    workingDirectoryFile: path.join(
      logsDir,
      `${baseName}${TERMINAL_HISTORY_WORKING_DIRECTORY_EXTENSION}`,
    ),
    cursorFile: path.join(logsDir, `${baseName}${TERMINAL_HISTORY_CURSOR_EXTENSION}`),
  } satisfies HistoryFiles
}

/** Writes the key beside its digest once; a file already holding another key is a collision. */
function ensureMetadataFile(fs: FileSystem.FileSystem, files: HistoryFiles, key: TerminalKey) {
  const collision = (cause?: PlatformError) =>
    Effect.fail(
      new Error('Terminal history digest collision', cause === undefined ? {} : { cause }),
    )
  const createOnce = fs
    .writeFileString(files.metadataFile, key, { flag: 'wx', mode: HISTORY_FILE_MODE })
    .pipe(
      Effect.catch((error) =>
        error.reason._tag === 'AlreadyExists'
          ? readIfPresentEffect(fs, files.metadataFile).pipe(
              Effect.flatMap((raced) => (raced === key ? Effect.void : collision(error))),
            )
          : Effect.fail(error),
      ),
    )
  return readIfPresentEffect(fs, files.metadataFile).pipe(
    Effect.flatMap((metadata) => {
      if (metadata === null) return createOnce
      return metadata === key ? Effect.void : collision()
    }),
    Effect.andThen(chmodPrivate(fs, files.metadataFile)),
    Effect.as(files),
  )
}

const listDirectoryEntries = (fs: FileSystem.FileSystem, logsDir: string) =>
  whenNotFound<readonly string[], readonly string[]>(fs.readDirectory(logsDir), [])

function readWorkingDirectoryEntry(fs: FileSystem.FileSystem, logsDir: string, entry: string) {
  return Effect.gen(function* () {
    const path = platformPath()
    const baseName = entry.slice(0, -TERMINAL_HISTORY_WORKING_DIRECTORY_EXTENSION.length)
    const [cwd, key] = yield* Effect.all(
      [
        fs.readFileString(path.join(logsDir, entry), 'utf8'),
        fs.readFileString(
          path.join(logsDir, `${baseName}${TERMINAL_HISTORY_METADATA_EXTENSION}`),
          'utf8',
        ),
      ],
      { concurrency: 'unbounded' },
    )
    const files = describeHistoryFiles(logsDir, key)
    if (files.baseName !== baseName) {
      return yield* Effect.fail(new Error('Terminal history metadata digest mismatch'))
    }
    const workingDirectory: TerminalHistoryWorkingDirectoryEntry = { key, cwd, files }
    return workingDirectory
  })
}

function listWorkingDirectories(logsDir: string) {
  return withFiles((fs) =>
    listDirectoryEntries(fs, logsDir).pipe(
      Effect.flatMap((entries) =>
        Effect.forEach(
          entries.filter((entry) => entry.endsWith(TERMINAL_HISTORY_WORKING_DIRECTORY_EXTENSION)),
          (entry) => readWorkingDirectoryEntry(fs, logsDir, entry),
          { concurrency: 'unbounded' },
        ),
      ),
    ),
  )
}

export function makeTerminalHistoryFiles(logsDir: string) {
  let directoryReady = false

  const describe = (key: TerminalKey) => describeHistoryFiles(logsDir, key)

  const ensureDirectory = async () => {
    if (directoryReady) return
    await withFiles((fs) =>
      fs
        .makeDirectory(logsDir, { recursive: true, mode: HISTORY_DIRECTORY_MODE })
        .pipe(Effect.andThen(Effect.ignore(fs.chmod(logsDir, HISTORY_DIRECTORY_MODE)))),
    )
    directoryReady = true
  }

  const ensureMetadata = (key: TerminalKey) =>
    withFiles((fs) => ensureMetadataFile(fs, describe(key), key))

  const ensureWorkingDirectory = async (key: TerminalKey, cwd: string) => {
    const files = await ensureMetadata(key)
    await withFiles((fs) =>
      readIfPresentEffect(fs, files.workingDirectoryFile).pipe(
        Effect.flatMap((existing) =>
          existing === cwd
            ? chmodPrivate(fs, files.workingDirectoryFile)
            : writePrivateEffect(fs, files.workingDirectoryFile, cwd),
        ),
      ),
    )
    return files
  }

  return {
    appendPrivate,
    describe,
    ensureDirectory,
    ensureMetadata,
    ensureWorkingDirectory,
    exists,
    async listOwnerEntries(ownerKey) {
      const entries = await withFiles((fs) => listDirectoryEntries(fs, logsDir))
      const prefix = `${digest(ownerKey)}.`
      return entries.filter((entry) => entry.startsWith(prefix))
    },
    listWorkingDirectories: () => listWorkingDirectories(logsDir),
    makePrivate: (file) => withFiles((fs) => chmodPrivate(fs, file)),
    pathForEntry: (entry) => platformPath().join(logsDir, entry),
    read: (file) => withFiles((fs) => fs.readFileString(file, 'utf8')),
    readIfPresent,
    remove: (files) =>
      withFiles((fs) =>
        Effect.forEach(files, (file) => fs.remove(file, { force: true }), {
          concurrency: 'unbounded',
          discard: true,
        }),
      ),
    rename: (from, to) => withFiles((fs) => fs.rename(from, to)),
    writePrivate,
    writePrivateAtomically,
  } satisfies TerminalHistoryFiles
}
