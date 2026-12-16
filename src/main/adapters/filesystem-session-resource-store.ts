import type { SessionId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import * as Path from 'effect/Path'
import { appPaths } from '../desktop-shell/app-paths'
import { SessionResourceStoreError } from '../errors'
import {
  SessionResourceStore,
  type SessionResourceStoreShape,
} from '../ports/session-resource-store'
import { removeManagedSessionResource } from './filesystem-session-resource-deletion'
import { copyBoundedSessionResourceFile } from './filesystem-session-resource-file-copy'
import { readBoundedSessionResourceSource } from './filesystem-session-resource-source-reader'
import {
  openManagedSessionResourceFile,
  readWholeSessionResource,
  sessionResourceStream,
} from './filesystem-session-resource-stream'
import {
  createSessionResourceTemporaryPathManager,
  SESSION_RESOURCE_TEMPORARY_SUFFIX,
} from './filesystem-session-resource-temporary-files'
import { sha256 } from './platform/hashing'
import type { ProtectedFileHandle } from './protected-files/protected-files'
import {
  type PlatformServices,
  platformPath,
  runPlatformEffect,
} from '../platform/platform-services'
import { realPathAsStored } from './filesystem/real-path-as-stored'
import { isPlatformFailure } from '../platform/platform-file-errors'

const RESOURCE_DIRECTORY = 'session-resources'
const MAX_DIRECTORY_ENTRY_BYTES = 255
const MAX_RESOURCE_ID_BYTES = 64
const MAX_EXTENSION_BYTES = 32

function storeError(operation: string, cause: unknown) {
  return new SessionResourceStoreError({ operation, cause })
}

function safeFileName(fileName: string) {
  const path = platformPath()
  const normalized = path.basename(fileName).replaceAll(/[^a-zA-Z0-9._-]/g, '-')
  return normalized.length > 0 ? normalized : 'resource'
}

function truncateUtf8(value: string, maxBytes: number) {
  if (Buffer.byteLength(value) <= maxBytes) return value
  let byteLength = 0
  let result = ''
  for (const character of value) {
    const characterBytes = Buffer.byteLength(character)
    if (byteLength + characterBytes > maxBytes) break
    byteLength += characterBytes
    result += character
  }
  return result
}

function truncateFileName(fileName: string, maxBytes: number) {
  const path = platformPath()
  if (Buffer.byteLength(fileName) <= maxBytes) return fileName
  const candidateExtension = path.extname(fileName)
  const extension =
    Buffer.byteLength(candidateExtension) <= MAX_EXTENSION_BYTES ? candidateExtension : ''
  const stem = extension ? fileName.slice(0, -extension.length) : fileName
  return `${truncateUtf8(stem, maxBytes - Buffer.byteLength(extension))}${extension}`
}

function managedFileName(resourceId: string, fileName: string) {
  const safeResourceId = truncateUtf8(safeFileName(resourceId), MAX_RESOURCE_ID_BYTES)
  const prefix = `${safeResourceId}-`
  const availableNameBytes =
    MAX_DIRECTORY_ENTRY_BYTES -
    Buffer.byteLength(prefix) -
    Buffer.byteLength(SESSION_RESOURCE_TEMPORARY_SUFFIX)
  return `${prefix}${truncateFileName(safeFileName(fileName), availableNameBytes)}`
}

function isWithinRoot(root: string, candidate: string) {
  const path = platformPath()
  const relative = path.relative(root, candidate)
  return relative.length > 0 && !relative.startsWith(`..${path.sep}`) && relative !== '..'
}

function digest(bytes: Uint8Array) {
  return sha256(bytes, 'hex')
}

function sessionDirectoryName(sessionId: string) {
  return sha256(sessionId, 'hex')
}

/**
 * The Session's folder under the resource root's real path. The folder must be a real folder, not
 * a link: its path is then its real path, inside the root, with no second real path to resolve
 * (one `lstat` where resolving cost a step per folder above it).
 */
function sessionDirectoryFor(realRoot: string, sessionId: string) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const target = path.join(realRoot, sessionDirectoryName(sessionId))
    yield* fs.makeDirectory(target).pipe(
      Effect.catchIf(
        (error) => isPlatformFailure(error, 'AlreadyExists'),
        () => Effect.void,
      ),
    )
    if ((yield* fs.lstat(target)).type !== 'Directory') {
      return yield* Effect.fail(new Error('Session resource directory is not a managed directory.'))
    }
    return target
  })
}

function writeBytesAtomically(temporaryPath: string, targetPath: string, bytes: Uint8Array) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    let ownsTemporary = false
    const written = Effect.scoped(
      Effect.gen(function* () {
        const file = yield* fs.open(temporaryPath, { flag: 'wx' })
        ownsTemporary = true
        yield* file.writeAll(bytes)
      }),
    )
    yield* Effect.andThen(written, fs.rename(temporaryPath, targetPath)).pipe(
      Effect.onError(() =>
        ownsTemporary ? Effect.ignore(fs.remove(temporaryPath, { force: true })) : Effect.void,
      ),
    )
  })
}

/** One store operation: its platform effect run once, a failure in the store's error. */
function storeOperation<A, E>(operation: string, effect: Effect.Effect<A, E, PlatformServices>) {
  return Effect.tryPromise({
    try: () => runPlatformEffect(effect),
    catch: (cause) => storeError(operation, cause),
  })
}

/**
 * `root`'s real path, resolved on first use and kept: a platform real path costs a step per
 * folder above the root (Effect's `realPath` took 0.5 ms, nine times Node's native one), and
 * every stored or read resource needs it.
 */
function realPathOnce(root: string) {
  let resolved: string | undefined
  return Effect.suspend(() =>
    resolved === undefined
      ? Effect.map(realPathAsStored(root), (realPath) => {
          resolved = realPath
          return realPath
        })
      : Effect.succeed(resolved),
  )
}

function makeStore(root: string) {
  const path = platformPath()
  const prepareTemporaryPath = createSessionResourceTemporaryPathManager()
  const resolveRealRoot = realPathOnce(root)
  // The root is made again before each write, in case it was removed.
  const realRoot = Effect.andThen(
    FileSystem.FileSystem.use((fs) => fs.makeDirectory(root, { recursive: true })),
    resolveRealRoot,
  )
  const managedFile = (managedPath: string) =>
    Effect.flatMap(resolveRealRoot, (real) =>
      Effect.tryPromise({
        try: () => openManagedSessionResourceFile({ lexical: root, real }, managedPath),
        catch: (cause) => cause,
      }),
    )
  /** `withFile` with the managed file open; the file closes after it. */
  const withManagedFile = <A>(
    managedPath: string,
    withFile: (handle: ProtectedFileHandle) => Promise<A>,
  ) =>
    Effect.acquireUseRelease(
      managedFile(managedPath),
      (handle) => Effect.tryPromise({ try: () => withFile(handle), catch: (cause) => cause }),
      (handle) => Effect.promise(() => handle.close().catch(() => undefined)),
    )

  function managedTarget(input: {
    readonly sessionId: SessionId
    readonly resourceId: string
    readonly fileName: string
  }) {
    return Effect.gen(function* () {
      const sessionDirectory = yield* sessionDirectoryFor(yield* realRoot, String(input.sessionId))
      const target = path.join(sessionDirectory, managedFileName(input.resourceId, input.fileName))
      const temporary = yield* prepareTemporaryPath(sessionDirectory, target)
      return { target, temporary }
    })
  }

  return {
    storeBytes: (input) =>
      storeOperation(
        'storeBytes',
        Effect.gen(function* () {
          const { target, temporary } = yield* managedTarget(input)
          yield* writeBytesAtomically(temporary, target, input.bytes)
          return {
            path: target,
            sha256: digest(input.bytes),
            sizeBytes: input.bytes.byteLength,
          }
        }),
      ),
    storeFile: (input) =>
      storeOperation(
        'storeFile',
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem
          const { target, temporary } = yield* managedTarget(input)
          const copied = yield* copyBoundedSessionResourceFile({
            sourcePath: input.sourcePath,
            temporaryPath: temporary,
            expectedSizeBytes: input.expectedSizeBytes,
            ...(input.expectedSha256 === undefined ? {} : { expectedSha256: input.expectedSha256 }),
            maxSizeBytes: input.maxSizeBytes,
          })
          yield* fs
            .rename(temporary, target)
            .pipe(Effect.onError(() => Effect.ignore(fs.remove(temporary, { force: true }))))
          return { path: target, ...copied }
        }),
      ),
    readSource: (input) =>
      Effect.tryPromise({
        try: () => readBoundedSessionResourceSource(input),
        catch: (cause) => storeError('readSource', cause),
      }),
    inspect: (managedPath) =>
      storeOperation(
        'inspect',
        withManagedFile(managedPath, async () => undefined),
      ),
    openReadStream: (managedPath) =>
      storeOperation('openReadStream', Effect.map(managedFile(managedPath), sessionResourceStream)),
    read: (managedPath) =>
      storeOperation('read', withManagedFile(managedPath, readWholeSessionResource)),
    remove: (managedPath) =>
      storeOperation('remove', removeManagedSessionResource(root, managedPath)),
    removeSession: (sessionId) =>
      storeOperation(
        'removeSession',
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem
          const realRoot = yield* realPathAsStored(root).pipe(
            Effect.map(Option.some),
            Effect.catchIf(
              (error) => isPlatformFailure(error, 'NotFound'),
              () => Effect.succeed(Option.none<string>()),
            ),
          )
          if (Option.isNone(realRoot)) return
          const target = path.join(realRoot.value, sessionDirectoryName(String(sessionId)))
          if (!isWithinRoot(realRoot.value, target)) {
            return yield* Effect.fail(new Error('Session resource cleanup target is invalid.'))
          }
          yield* fs.remove(target, { recursive: true, force: true })
        }),
      ),
  } satisfies SessionResourceStoreShape
}

export function makeFilesystemSessionResourceStoreLayer(root: string) {
  return Layer.succeed(SessionResourceStore, SessionResourceStore.of(makeStore(root)))
}

export const FilesystemSessionResourceStoreLive = Layer.effect(
  SessionResourceStore,
  Effect.sync(() => {
    const path = platformPath()
    const root = path.join(appPaths.userData(), RESOURCE_DIRECTORY)
    return SessionResourceStore.of(makeStore(root))
  }),
)
