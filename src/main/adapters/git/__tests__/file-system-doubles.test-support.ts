/** The file system's answers, for a test that alters main code's file operations (ADR 0083). */
import * as ByteSize from 'effect/ByteSize'
import type * as FileSystem from 'effect/FileSystem'
import * as Option from 'effect/Option'
import * as PlatformError from 'effect/PlatformError'

/** The platform's reason for each system code, as Node's file system gives it. */
const REASON_OF_CODE: Readonly<Record<string, PlatformError.SystemErrorTag>> = {
  ENOENT: 'NotFound',
  EACCES: 'PermissionDenied',
  EPERM: 'PermissionDenied',
  EEXIST: 'AlreadyExists',
  EISDIR: 'BadResource',
  ENOTDIR: 'BadResource',
  ELOOP: 'BadResource',
  EBUSY: 'Busy',
  ENOTEMPTY: 'DirectoryNotEmpty',
}

/**
 * The failure Node's file system gives for the system code `code` (`EBUSY`, `ENOSPC`), with
 * Node's error, `message`, under it.
 */
export function systemFailure(input: {
  readonly code: string
  readonly method: string
  readonly path: string
  readonly message?: string
}) {
  const { code, method, path } = input
  const message = input.message ?? `${code}: as the test says`
  return PlatformError.systemError({
    _tag: REASON_OF_CODE[code] ?? 'Unknown',
    module: 'FileSystem',
    method,
    pathOrDescriptor: path,
    cause: Object.assign(new Error(message), { code }),
  })
}

/** What a file system says of an entry of `type`, with nothing else known about it. */
export function fakeFileInfo(type: FileSystem.File.Type) {
  const info: FileSystem.File.Info = {
    type,
    mtime: Option.none(),
    atime: Option.none(),
    birthtime: Option.none(),
    dev: 0n,
    ino: Option.none(),
    mode: 0o644,
    nlink: Option.none(),
    uid: Option.none(),
    gid: Option.none(),
    rdev: Option.none(),
    size: ByteSize.bytes(0),
    blksize: Option.none(),
    blocks: Option.none(),
  }
  return info
}
