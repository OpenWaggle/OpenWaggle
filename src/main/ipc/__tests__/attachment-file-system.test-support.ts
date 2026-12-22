/*
 * The platform FileSystem the Session Host's attachment code reads and writes through (ADR 0089),
 * answered by the attachment harness's in-memory disk: each member calls the harness's mock of
 * the `node:fs/promises` function it stands for, so a test still reads and asserts those mocks.
 */
import { fromPartial } from '@total-typescript/shoehorn'
import * as ByteSize from 'effect/ByteSize'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Option from 'effect/Option'
import * as PlatformError from 'effect/PlatformError'
import * as Context from 'effect/Context'
import { afterEach, beforeEach, type Mock } from 'vitest'
import { installPlatformServices } from '../../platform/platform-services'
import { FIXTURE_DEVICE, fixtureInode } from './attachment-file-handle.test-support'
import { nodePlatformServices } from '../../test-support/platform-file-system'

type AsyncMock = Mock<(...args: never[]) => Promise<unknown>>

export interface MockedDisk {
  readonly statMock: AsyncMock
  readonly readFileMock: AsyncMock
  readonly writeFileMock: AsyncMock
  readonly renameMock: AsyncMock
  readonly rmMock: AsyncMock
  readonly realpathMock: AsyncMock
  readonly mkdirMock: AsyncMock
  readonly readdirMock: AsyncMock
  /** The paths the disk holds; a folder above one of them is there too. */
  readonly files: ReadonlyMap<string, unknown>
}

interface MockedStats {
  readonly size: number
  readonly isFile: () => boolean
  readonly isDirectory: () => boolean
  readonly mtimeMs: number
}

function isMockedStats(value: unknown): value is MockedStats {
  return typeof value === 'object' && value !== null && 'isFile' in value && 'size' in value
}

/** The harness throws `ENOENT: <path>` for a path it does not hold, with or without a `code`. */
function failureOf(method: string, path: string, cause: unknown) {
  const missing =
    cause instanceof Error &&
    (('code' in cause && cause.code === 'ENOENT') || cause.message.startsWith('ENOENT'))
  return PlatformError.systemError({
    _tag: missing ? 'NotFound' : 'Unknown',
    module: 'FileSystem',
    method,
    pathOrDescriptor: path,
    cause,
  })
}

/** Calls a harness mock with `args`, as the `node:fs/promises` function it stands for. */
function call(method: string, path: string, mock: AsyncMock, args: readonly unknown[]) {
  return Effect.tryPromise({
    try: () => {
      const answer: unknown = Reflect.apply(mock, undefined, args)
      return Promise.resolve(answer)
    },
    catch: (cause) => failureOf(method, path, cause),
  })
}

function infoOf(path: string, stats: unknown) {
  if (!isMockedStats(stats)) throw new Error('The harness stat answered no stats.')
  return fromPartial<FileSystem.File.Info>({
    dev: BigInt(FIXTURE_DEVICE),
    ino: Option.some(BigInt(fixtureInode(path))),
    type: stats.isDirectory() ? 'Directory' : stats.isFile() ? 'File' : 'Unknown',
    size: ByteSize.bytes(stats.size),
    mtime: Option.some(new Date(stats.mtimeMs)),
    uid: Option.none<number>(),
    gid: Option.none<number>(),
  })
}

function withoutUndefined(options: object | undefined) {
  if (options === undefined) return undefined
  return Object.fromEntries(Object.entries(options).filter(([, value]) => value !== undefined))
}

/** A folder the disk holds because a file sits under it, with its own device and inode. */
function folderInfoOf(path: string) {
  return fromPartial<FileSystem.File.Info>({
    dev: BigInt(FIXTURE_DEVICE),
    ino: Option.some(BigInt(fixtureInode(path))),
    type: 'Directory',
    size: ByteSize.bytes(0),
    mtime: Option.none<Date>(),
    mode: 0o700,
    uid: Option.none<number>(),
    gid: Option.none<number>(),
  })
}

function mockedDiskFileSystem(disk: MockedDisk) {
  const folderAbove = (path: string) =>
    !disk.files.has(path) &&
    [...disk.files.keys()].some((filePath) =>
      filePath.startsWith(path.endsWith('/') ? path : `${path}/`),
    )
  // A real path walks every folder from the root (real-path-as-stored.ts), so a folder above a
  // file answers stat and lstat as a directory, as the harness's realpath says it is there.
  const stat = (path: string) =>
    folderAbove(path)
      ? Effect.succeed(folderInfoOf(path))
      : call('stat', path, disk.statMock, [path]).pipe(Effect.map((stats) => infoOf(path, stats)))
  return FileSystem.makeNoop({
    stat,
    lstat: stat,
    realPath: (path) => call('realPath', path, disk.realpathMock, [path]).pipe(Effect.map(String)),
    readFile: (path) =>
      call('readFile', path, disk.readFileMock, [path]).pipe(
        Effect.map((content) =>
          content instanceof Uint8Array ? content : new TextEncoder().encode(String(content)),
        ),
      ),
    readFileString: (path, encoding) =>
      call('readFile', path, disk.readFileMock, [path, encoding ?? 'utf8']).pipe(
        Effect.map((content) => String(content)),
      ),
    readDirectory: (path) =>
      call('readDirectory', path, disk.readdirMock, [path]).pipe(
        Effect.map((entries) => (Array.isArray(entries) ? entries.map(String) : [])),
      ),
    writeFile: (path, data, options) =>
      call('writeFile', path, disk.writeFileMock, [path, data, withoutUndefined(options)]).pipe(
        Effect.asVoid,
      ),
    open: (path, options) =>
      Effect.gen(function* () {
        const flag = options?.flag ?? 'r'
        if (flag === 'wx' && disk.files.has(path)) {
          return yield* Effect.fail(
            PlatformError.systemError({
              _tag: 'AlreadyExists',
              module: 'FileSystem',
              method: 'open',
              pathOrDescriptor: path,
              cause: Object.assign(new Error(`EEXIST: ${path}`), { code: 'EEXIST' }),
            }),
          )
        }
        if (flag === 'wx' || flag === 'w') {
          yield* call('writeFile', path, disk.writeFileMock, [
            path,
            new Uint8Array(0),
            withoutUndefined(options),
          ])
        }
        return fromPartial<FileSystem.File>({
          writeAll: (chunk: Uint8Array) =>
            call('writeFile', path, disk.writeFileMock, [path, chunk, { flag: 'a' }]).pipe(
              Effect.asVoid,
            ),
        })
      }),
    writeFileString: (path, data, options) =>
      call('writeFile', path, disk.writeFileMock, [
        path,
        data,
        { encoding: 'utf8', ...withoutUndefined(options) },
      ]).pipe(Effect.asVoid),
    rename: (from, to) => call('rename', from, disk.renameMock, [from, to]).pipe(Effect.asVoid),
    remove: (path, options) =>
      call('remove', path, disk.rmMock, [path, withoutUndefined(options)]).pipe(Effect.asVoid),
    makeDirectory: (path, options) =>
      call('makeDirectory', path, disk.mkdirMock, [path, withoutUndefined(options)]).pipe(
        Effect.asVoid,
      ),
  })
}

/** Installs the mocked disk as the platform FileSystem for each test of the calling file. */
export function installMockedDiskInEachTest(disk: MockedDisk) {
  beforeEach(() => {
    installPlatformServices(
      Context.add(nodePlatformServices(), FileSystem.FileSystem, mockedDiskFileSystem(disk)),
    )
  })
  afterEach(() => installPlatformServices(nodePlatformServices()))
}
