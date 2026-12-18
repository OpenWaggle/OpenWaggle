/**
 * Files as the MCP and extension adapters read them on the platform FileSystem (ADR 0089): text
 * decoded as Node's `readFile(file, 'utf8')` decoded it, execute permission, the reason's tag in
 * place of Node's `code`, and the system's own words for what a person reads.
 */
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Option from 'effect/Option'
import * as Path from 'effect/Path'
import type { PlatformError } from 'effect/PlatformError'
import { type ProcessCredentials, processCredentials } from './platform/platform-info'
import { isPlatformFailure } from '../platform/platform-file-errors'
import { runPlatformEffect } from '../platform/platform-services'

/**
 * A file's UTF-8 text with a byte order mark kept, as Node's `readFile(file, 'utf8')` gave it.
 * `FileSystem.readFileString` drops the mark, which would change a hashed manifest's content hash
 * and the bytes an edited `mcp.json` keeps.
 */
export function fileText(filePath: string) {
  return FileSystem.FileSystem.use((fs) =>
    Effect.map(fs.readFile(filePath), (bytes) =>
      new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes),
    ),
  )
}

/** `fileText`, or undefined when nothing is at `filePath`; any other failure stays a failure. */
export function fileTextIfPresent(filePath: string) {
  return fileText(filePath).pipe(
    Effect.catchIf(
      (error) => isPlatformFailure(error, 'NotFound'),
      () => Effect.undefined,
    ),
  )
}

/** `fileText` from Promise code. */
export function readFileText(filePath: string) {
  return runPlatformEffect(fileText(filePath))
}

export interface TemporaryFileWrite {
  /** The new file's mode (umask applies), as `writeFile`'s `mode`. */
  readonly mode?: number
  /** The mode of folders created on the way to the file. */
  readonly directoryMode?: number
  /** Removed after `place` fails (`failure`, the default), or always (`always`). */
  readonly removeAfter?: 'failure' | 'always'
  /** Synced to disk before it is placed, so a crash right after leaves the old file or the new one. */
  readonly durable?: boolean
}

/**
 * Writes `content` (text as UTF-8, or bytes as they are) to a new file at `filePath` (or truncates
 * the one there) and syncs it to disk before closing it, as `open`, `writeFile`, `sync` and
 * `close` on a Node file handle did.
 */
export function writeFileSynced(
  filePath: string,
  content: string | Uint8Array,
  options: {
    readonly mode?: number
    /** Fail with `AlreadyExists` rather than truncate a file that is there. */
    readonly exclusive?: boolean
  },
) {
  return Effect.scoped(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const file = yield* fs.open(filePath, {
        flag: options.exclusive === true ? 'wx' : 'w',
        ...(options.mode === undefined ? {} : { mode: options.mode }),
      })
      yield* file.writeAll(
        typeof content === 'string' ? new TextEncoder().encode(content) : content,
      )
      yield* file.sync
    }),
  )
}

/**
 * Writes `text` to a new temporary file beside `filePath` (`<file>.<uuid>.tmp`, its folder created
 * first), then `place`s it: renames it over the file, links it, and so on. The temporary file is
 * removed when that fails, or always.
 */
export function throughTemporaryFile<A>(
  filePath: string,
  text: string,
  options: TemporaryFileWrite,
  place: (fs: FileSystem.FileSystem, temporaryPath: string) => Effect.Effect<A, PlatformError>,
) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    yield* fs.makeDirectory(path.dirname(filePath), {
      recursive: true,
      ...(options.directoryMode === undefined ? {} : { mode: options.directoryMode }),
    })
    const temporaryPath = `${filePath}.${globalThis.crypto.randomUUID()}.tmp`
    const remove = Effect.ignore(fs.remove(temporaryPath, { force: true }))
    const mode = options.mode === undefined ? {} : { mode: options.mode }
    const write = options.durable
      ? writeFileSynced(temporaryPath, text, mode)
      : fs.writeFileString(temporaryPath, text, mode)
    const written = Effect.andThen(write, place(fs, temporaryPath))
    return yield* options.removeAfter === 'always'
      ? Effect.ensuring(written, remove)
      : Effect.onError(written, () => remove)
  })
}

/** Replaces `filePath` with `text` whole: a reader sees the old file or the new one. */
export function writeFileAtomically(filePath: string, text: string, options: TemporaryFileWrite) {
  return throughTemporaryFile(filePath, text, options, (fs, temporaryPath) =>
    fs.rename(temporaryPath, filePath),
  )
}

const OWNER_EXECUTE = 0o100
const GROUP_EXECUTE = 0o010
const OTHERS_EXECUTE = 0o001
const ANY_EXECUTE = OWNER_EXECUTE | GROUP_EXECUTE | OTHERS_EXECUTE
const ROOT_UID = 0

/**
 * The execute bit `access(2)` checks for this process: root may run anything with an execute bit;
 * otherwise the owner's bit when the process's effective user owns the file, else the group's bit
 * when the file's group is one of the process's, else the others' bit.
 */
function executeBitFor(info: FileSystem.File.Info, credentials: ProcessCredentials) {
  if (credentials.uid === ROOT_UID) return ANY_EXECUTE
  if (Option.contains(info.uid, credentials.uid)) return OWNER_EXECUTE
  const inGroup = Option.exists(
    info.gid,
    (gid) => gid === credentials.gid || credentials.groups.includes(gid),
  )
  return inGroup ? GROUP_EXECUTE : OTHERS_EXECUTE
}

/**
 * Whether this process may run `filePath`, as `access(file, X_OK)` answers (FileSystem has no
 * `access`): on POSIX the execute bit for this process's user, group or others (`executeBitFor`);
 * on Windows, anything there. A missing or unreadable path is not.
 */
export function isExecutablePath(filePath: string) {
  return FileSystem.FileSystem.use((fs) => fs.stat(filePath)).pipe(
    Effect.map((info) => {
      const credentials = processCredentials()
      if (credentials === undefined) return true
      return (info.mode & executeBitFor(info, credentials)) !== 0
    }),
    Effect.orElseSucceed(() => false),
  )
}

/** Whether something is at `filePath`, as `existsSync` answered: a path that cannot be checked is not. */
export function pathExists(filePath: string) {
  return FileSystem.FileSystem.use((fs) => fs.exists(filePath)).pipe(
    Effect.orElseSucceed(() => false),
  )
}
