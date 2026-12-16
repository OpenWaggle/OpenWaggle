/**
 * Tests that watch or hold file operations: Node's platform services with some FileSystem methods
 * replaced (ADR 0083). Code under test reaches files through `runPlatformEffect`, so a test
 * replaces the method there, not a `node:fs` import.
 */
import * as NodeServices from '@effect/platform-node/NodeServices'
import * as ByteSize from 'effect/ByteSize'
import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import * as PlatformError from 'effect/PlatformError'
import * as Scope from 'effect/Scope'
import { afterEach, beforeEach } from 'vitest'
import { installPlatformServices } from '../platform/platform-services'

/** Node's platform services, built the way the Vitest setup file builds them. */
export function nodePlatformServices() {
  return Effect.runSync(Layer.buildWithScope(NodeServices.layer, Scope.makeUnsafe()))
}

/** Puts Node's own platform services back, after a test installed others. */
export function restoreNodePlatformServices() {
  installPlatformServices(nodePlatformServices())
}

/** FileSystem members a test gives, or builds from Node's own to wrap them. */
export type FileSystemOverrides =
  | Partial<FileSystem.FileSystem>
  | ((node: FileSystem.FileSystem) => Partial<FileSystem.FileSystem>)

/**
 * Installs Node's platform services with some FileSystem members replaced, for a branch the disk
 * will not give on demand or a test that counts calls. Call `restore` (in `afterEach`) to put
 * Node's own file system back.
 */
export function installFileSystemOverrides(overrides: FileSystemOverrides) {
  const services = nodePlatformServices()
  const node = Context.get(services, FileSystem.FileSystem)
  const replaced = typeof overrides === 'function' ? overrides(node) : overrides
  installPlatformServices(
    Context.add(services, FileSystem.FileSystem, FileSystem.makeNoop({ ...node, ...replaced })),
  )
  return { restore: restoreNodePlatformServices }
}

/** Replaces FileSystem members for each test in the calling file or `describe` block. */
export function overrideFileSystemInEachTest(overrides: FileSystemOverrides) {
  beforeEach(() => {
    installFileSystemOverrides(overrides)
  })
  afterEach(restoreNodePlatformServices)
}

/** For each test, FileSystem's `exists` answers from `isThere`: whether a folder is there. */
export function answerExistsInEachTest(isThere: (path: string) => boolean) {
  overrideFileSystemInEachTest({ exists: (path) => Effect.sync(() => isThere(path)) })
}

/** A platform failure as Effect's Node file system reports one, with Node's `code` under it. */
export function fileSystemFailure(
  tag: PlatformError.SystemErrorTag,
  method: string,
  options: { readonly path?: string; readonly code?: string } = {},
) {
  return PlatformError.systemError({
    _tag: tag,
    module: 'FileSystem',
    method,
    ...(options.path === undefined ? {} : { pathOrDescriptor: options.path }),
    ...(options.code === undefined
      ? {}
      : { cause: Object.assign(new Error(options.code), { code: options.code }) }),
  })
}

const FAKE_FILE_MODE = 0o644

/** What `stat` answers for a file of `type` and `size` bytes. */
export function fileInfo(type: FileSystem.File.Type, size: number) {
  const info: FileSystem.File.Info = {
    type,
    mtime: Option.some(new Date(1)),
    atime: Option.some(new Date(1)),
    birthtime: Option.some(new Date(1)),
    dev: BigInt(1),
    ino: Option.some(BigInt(1)),
    mode: FAKE_FILE_MODE,
    nlink: Option.some(BigInt(1)),
    uid: Option.none(),
    gid: Option.none(),
    rdev: Option.none(),
    size: ByteSize.bytes(size),
    blksize: Option.none(),
    blocks: Option.none(),
  }
  return info
}

const unused = (method: string) => Effect.fail(fileSystemFailure('Unknown', method))

/** An open file whose `stat` and reads the test gives; everything else fails. */
export function fakeFile(parts: Partial<Pick<FileSystem.File, 'stat' | 'read' | 'readAlloc'>>) {
  const file: FileSystem.File = {
    [FileSystem.FileTypeId]: FileSystem.FileTypeId,
    stat: parts.stat ?? unused('stat'),
    seek: () => unused('seek'),
    sync: unused('sync'),
    read: parts.read ?? (() => unused('read')),
    readAlloc: parts.readAlloc ?? (() => unused('readAlloc')),
    truncate: () => unused('truncate'),
    write: () => unused('write'),
    writeAll: () => unused('writeAll'),
  }
  return file
}

/** `FileSystem.open` answering `file`, calling `onClose` when its scope closes. */
export function openingFile(file: FileSystem.File, onClose: () => void = () => undefined) {
  return Effect.acquireRelease(Effect.succeed(file), () => Effect.sync(onClose))
}

/**
 * Installs Node's platform services where the real path of `target` never answers, as a stalled
 * disk would: `realPathAsStored` looks its last name up with lstat (realPath on Windows), and
 * `onStall` runs when that lookup starts. Every other path resolves on the real disk.
 */
export function installStalledRealPath(target: string, onStall: () => void) {
  const disk = Context.get(nodePlatformServices(), FileSystem.FileSystem)
  const stall = <A>(candidate: string, other: Effect.Effect<A, PlatformError.PlatformError>) => {
    if (candidate !== target) return other
    onStall()
    return Effect.never
  }
  return installFileSystemOverrides({
    realPath: (candidate) => stall(candidate, disk.realPath(candidate)),
    lstat: (candidate) => stall(candidate, disk.lstat(candidate)),
  })
}
