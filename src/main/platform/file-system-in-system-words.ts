/**
 * The FileSystem main code runs on fails in the system's words (ADR 0089). Effect's Node file
 * system fails with a `PlatformError` whose own message (`NotFound: FileSystem.readFile (…)`) does
 * not say why; Node's error is still there as the reason's cause. `platform-services.ts` hands out
 * every installed FileSystem through `fileSystemInSystemWords`, so each failure it gives, from an
 * operation, an open file, a stream or a sink, carries Node's message (`ENOENT: no such file or
 * directory, open '…'`) and `code`: what a person reads for a file failure is Node's wording, and
 * a caller that tells failures apart by `code` keeps working. The reason and its tag stay, for the
 * code that matches on them. The child process spawner is handed out the same way: a spawn fails
 * on the file system too (a working folder that is not there, an executable not found).
 *
 * A child script of the Git tests imports this module (through `platform-services.ts`), so it
 * imports no file of the repository.
 */
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import { type ChildProcessSpawner, make as makeSpawner } from 'effect/process/ChildProcessSpawner'
import {
  isPlatformError,
  type PlatformError,
  systemError,
  type SystemErrorTag,
} from 'effect/PlatformError'
import * as Sink from 'effect/Sink'
import * as Stream from 'effect/Stream'

/** The system's error under a platform error (Node's `ENOENT: …`), or undefined. */
export function systemErrorOf(error: unknown) {
  if (!isPlatformError(error)) return undefined
  const cause: unknown = error.reason.cause
  return cause instanceof Error ? cause : undefined
}

/** An error's own string `code`, or undefined. */
export function ownCode(error: unknown) {
  const code: unknown =
    typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined
  return typeof code === 'string' ? code : undefined
}

/**
 * `error`, for a platform error with the system's error under it, with that error's message, name
 * and `code` (so `String(error)` reads `Error: ENOENT: …`), as Node's file system failed before ADR 0089; the reason's tag stays for new code. Any
 * other value is returned as it is.
 */
export function inSystemWords<E>(error: E) {
  const systemError = systemErrorOf(error)
  if (!systemError) return error
  for (const key of ['message', 'name'] as const) {
    Object.defineProperty(error, key, {
      value: systemError[key],
      configurable: true,
      writable: true,
    })
  }
  const code = ownCode(systemError)
  if (code !== undefined) {
    Object.defineProperty(error, 'code', { value: code, configurable: true, enumerable: true })
  }
  return error
}

/**
 * A failure main code makes itself where Node's file system would have failed (a link loop its
 * own walk found, an empty path), worded as Node words it: `CODE: description, syscall 'path'`.
 */
export function systemFailure(input: {
  readonly tag: SystemErrorTag
  readonly code: string
  readonly description: string
  readonly method: string
  readonly syscall: string
  readonly path: string
}) {
  const { tag, code, description, method, syscall, path } = input
  const cause = Object.assign(new Error(`${code}: ${description}, ${syscall} '${path}'`), {
    code,
    syscall,
    path,
  })
  return inSystemWords(
    systemError({
      _tag: tag,
      module: 'FileSystem',
      method,
      pathOrDescriptor: path,
      syscall,
      cause,
    }),
  )
}

function inWords<A, R>(effect: Effect.Effect<A, PlatformError, R>) {
  return Effect.mapError(effect, inSystemWords)
}

function fileInSystemWords(file: FileSystem.File) {
  const inSystemWordsFile: FileSystem.File = {
    [FileSystem.FileTypeId]: FileSystem.FileTypeId,
    stat: inWords(file.stat),
    seek: (...args) => inWords(file.seek(...args)),
    sync: inWords(file.sync),
    read: (...args) => inWords(file.read(...args)),
    readAlloc: (...args) => inWords(file.readAlloc(...args)),
    truncate: (...args) => inWords(file.truncate(...args)),
    write: (...args) => inWords(file.write(...args)),
    writeAll: (...args) => inWords(file.writeAll(...args)),
  }
  return inSystemWordsFile
}

/** `fs`, with every failure it gives in the system's words (`inSystemWords`). */
export function fileSystemInSystemWords(fs: FileSystem.FileSystem) {
  const inSystemWordsFileSystem: FileSystem.FileSystem = {
    ...fs,
    access: (...args) => inWords(fs.access(...args)),
    copy: (...args) => inWords(fs.copy(...args)),
    copyFile: (...args) => inWords(fs.copyFile(...args)),
    chmod: (...args) => inWords(fs.chmod(...args)),
    chown: (...args) => inWords(fs.chown(...args)),
    glob: (...args) => inWords(fs.glob(...args)),
    exists: (...args) => inWords(fs.exists(...args)),
    link: (...args) => inWords(fs.link(...args)),
    lstat: (...args) => inWords(fs.lstat(...args)),
    makeDirectory: (...args) => inWords(fs.makeDirectory(...args)),
    makeTempDirectory: (...args) => inWords(fs.makeTempDirectory(...args)),
    makeTempDirectoryScoped: (...args) => inWords(fs.makeTempDirectoryScoped(...args)),
    makeTempFile: (...args) => inWords(fs.makeTempFile(...args)),
    makeTempFileScoped: (...args) => inWords(fs.makeTempFileScoped(...args)),
    open: (...args) => inWords(Effect.map(fs.open(...args), fileInSystemWords)),
    readDirectory: (...args) => inWords(fs.readDirectory(...args)),
    readDirectoryEntries: (...args) => inWords(fs.readDirectoryEntries(...args)),
    readFile: (...args) => inWords(fs.readFile(...args)),
    readFileString: (...args) => inWords(fs.readFileString(...args)),
    readLink: (...args) => inWords(fs.readLink(...args)),
    realPath: (...args) => inWords(fs.realPath(...args)),
    remove: (...args) => inWords(fs.remove(...args)),
    rename: (...args) => inWords(fs.rename(...args)),
    sink: (...args) => Sink.mapError(fs.sink(...args), inSystemWords),
    stat: (...args) => inWords(fs.stat(...args)),
    stream: (...args) => Stream.mapError(fs.stream(...args), inSystemWords),
    symlink: (...args) => inWords(fs.symlink(...args)),
    truncate: (...args) => inWords(fs.truncate(...args)),
    utimes: (...args) => inWords(fs.utimes(...args)),
    watch: (...args) => Stream.mapError(fs.watch(...args), inSystemWords),
    writeFile: (...args) => inWords(fs.writeFile(...args)),
    writeFileString: (...args) => inWords(fs.writeFileString(...args)),
  }
  return inSystemWordsFileSystem
}

/** `spawner`, with a spawn's failure in the system's words (`inSystemWords`). */
export function spawnerInSystemWords(spawner: ChildProcessSpawner['Service']) {
  return makeSpawner((command) => inWords(spawner.spawn(command)))
}
