import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import { SessionExportArtifactError } from '../errors'
import type { SessionExportOperationRecord } from '../ports/session-export-operation-repository'
import type { SessionExportSourceFile } from '../ports/session-export-resource-resolver'
import { assertFilesystemWriteScope } from '../utils/filesystem-write-scope'
import {
  installArtifactDescriptorInBoundDirectory,
  installArtifactInBoundDirectory,
  sameFilesystemEntry,
} from './filesystem-session-export-bound-installer'
import { sha256Hasher } from './platform/hashing'
import { platformPath, platformPathFor, runPlatformEffect } from '../platform/platform-services'
import { temporaryDirectory } from './platform/platform-info'
import { createExclusiveFile, type ExclusiveFileHandle } from './protected-files/exclusive-files'
import { openGuardedFile } from './protected-files/protected-files'
import { isPlatformFailure, withFileSystem } from '../platform/platform-file-errors'

const OWNER_FILE_MODE = 0o600
const COPY_BUFFER_BYTES = 1024 * 1024

interface FileIdentity {
  readonly dev: number | bigint
  readonly ino: number | bigint
}

/** Whether something is at `filePath`; a failure other than a missing path is a failure. */
export function pathExists(filePath: string) {
  return runPlatformEffect(
    FileSystem.FileSystem.use((fs) => fs.stat(filePath)).pipe(
      Effect.as(true),
      Effect.catchIf(
        (error) => isPlatformFailure(error, 'NotFound'),
        () => Effect.succeed(false),
      ),
    ),
  )
}

/** A new file in the temporary folder that only its descriptor reaches: its name is removed. */
export async function openUnlinkedScopedExportFile(label: string) {
  const path = platformPath()
  const temporaryPath = path.join(
    temporaryDirectory(),
    `.openwaggle-export-${label}-${globalThis.crypto.randomUUID()}.pending`,
  )
  const handle = await createExclusiveFile(temporaryPath, OWNER_FILE_MODE)
  try {
    await withFileSystem((fs) => fs.remove(temporaryPath))
    return handle
  } catch (error) {
    await handle.close().catch(() => undefined)
    throw error
  }
}

export function sessionExportArtifactError(operation: string, cause: unknown) {
  return new SessionExportArtifactError({
    operation,
    message: cause instanceof Error ? cause.message : String(cause),
    cause,
  })
}

export function openNewExportArtifact(filePath: string) {
  return createExclusiveFile(filePath, OWNER_FILE_MODE)
}

/** Flushes the folder holding `filePath`, where the system can; some cannot sync a folder. */
function syncParent(filePath: string) {
  return runPlatformEffect(
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const path = yield* Path.Path
        const directory = yield* fs.open(path.dirname(filePath), { noFollow: true })
        yield* directory.sync
      }),
    ).pipe(Effect.ignore),
  )
}

/** Whether the file at `filePath`, not following a link there, is a regular file with `expected`'s identity. */
async function isArtifactAt(filePath: string, expected: FileIdentity) {
  const handle = await openGuardedFile(filePath)
  try {
    const [status, identity] = await Promise.all([handle.status(), handle.exactIdentity()])
    return (
      status.kind === 'file' &&
      sameFilesystemEntry({ dev: identity.device, ino: identity.inode }, expected)
    )
  } finally {
    await handle.close()
  }
}

export async function assertOperationPathScope(
  operation: SessionExportOperationRecord,
  candidatePath: string,
) {
  const path = platformPath()
  if (!operation.destinationRoot) return
  const scope = await assertFilesystemWriteScope({
    roots: [operation.destinationRoot],
    destinationPath: candidatePath,
  })
  if (
    path.resolve(scope.rootPath) !== path.resolve(operation.destinationRoot) ||
    path.resolve(scope.destinationPath) !== path.resolve(candidatePath)
  ) {
    throw new Error('The export destination no longer matches its authorized filesystem scope.')
  }
}

export async function installExportArtifact(
  operation: SessionExportOperationRecord,
  expectedArtifact: FileIdentity,
  scopedSourceHandle?: ExclusiveFileHandle,
) {
  await assertOperationPathScope(operation, operation.destinationPath)
  if (operation.destinationRoot) {
    if (!scopedSourceHandle) {
      throw new Error('Scoped export installation requires its open staging descriptor.')
    }
    const identity = await scopedSourceHandle.exactIdentity()
    if (!sameFilesystemEntry({ dev: identity.device, ino: identity.inode }, expectedArtifact)) {
      throw new Error('The staged export artifact changed before installation.')
    }
    await installArtifactDescriptorInBoundDirectory({
      sourceHandle: scopedSourceHandle,
      sourceDigest: await digestFileHandle(scopedSourceHandle),
      destinationPath: operation.destinationPath,
      destinationRoot: operation.destinationRoot,
      overwriteExisting: operation.overwriteExisting,
    })
    await assertOperationPathScope(operation, operation.destinationPath)
    await syncParent(operation.destinationPath)
    return
  }
  if (!(await isArtifactAt(operation.temporaryPath, expectedArtifact))) {
    throw new Error('The staged export artifact changed before installation.')
  }
  await installArtifactInBoundDirectory({
    sourcePath: operation.temporaryPath,
    destinationPath: operation.destinationPath,
    ...(operation.destinationRoot ? { destinationRoot: operation.destinationRoot } : {}),
    overwriteExisting: operation.overwriteExisting,
    expectedArtifact,
  })
  if (!(await isArtifactAt(operation.destinationPath, expectedArtifact))) {
    throw new Error('The installed export artifact does not match the staged artifact.')
  }
  await assertOperationPathScope(operation, operation.destinationPath)
  await syncParent(operation.destinationPath)
}

/** The SHA-256 of a whole open file, read by position from its start. */
export async function digestFileHandle(
  handle: Pick<ExclusiveFileHandle, 'read'>,
  signal?: AbortSignal,
) {
  const digest = sha256Hasher()
  const buffer = Buffer.allocUnsafe(COPY_BUFFER_BYTES)
  let position = 0
  while (true) {
    throwIfCopyAborted(signal)
    const bytesRead = await handle.read(buffer, 0, buffer.length, position)
    if (bytesRead === 0) return digest.digest('hex')
    digest.update(buffer.subarray(0, bytesRead))
    position += bytesRead
  }
}

export async function verifyInstalledExportArtifact(
  operation: SessionExportOperationRecord,
  receipt: { readonly sha256: string; readonly sizeBytes: number },
) {
  await assertOperationPathScope(operation, operation.destinationPath)
  try {
    const handle = await openGuardedFile(operation.destinationPath)
    try {
      const status = await handle.status()
      if (status.kind !== 'file' || status.size !== receipt.sizeBytes) return false
      return (await digestFileHandle(handle)) === receipt.sha256
    } finally {
      await handle.close()
    }
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return false
    throw error
  }
}

export function normalizeResourcePath(resourcePath: string) {
  const slashPath = resourcePath.replaceAll('\\', '/').trim()
  if (!slashPath || platformPathFor('posix').isAbsolute(slashPath)) {
    throw new Error('Export resource path must be relative.')
  }
  const normalized = platformPathFor('posix').normalize(slashPath)
  if (normalized === '..' || normalized.startsWith('../')) {
    throw new Error('Export resource path cannot leave the bundle.')
  }
  return normalized.replace(/^\.\//, '')
}

function throwIfCopyAborted(signal?: AbortSignal) {
  if (!signal?.aborted) return
  throw signal.reason instanceof Error
    ? signal.reason
    : new Error('Export resource copy cancelled.')
}

/** The opened source still has the identity and size its descriptor was authorized with. */
async function assertAuthorizedSource(
  source: AuthorizedCopySource,
  expected: { readonly size: number; readonly identity: FileIdentity },
) {
  const [status, identity] = await Promise.all([source.status(), source.exactIdentity()])
  if (
    !sameFilesystemEntry({ dev: identity.device, ino: identity.inode }, expected.identity) ||
    status.size !== expected.size
  ) {
    throw new Error('Export resource changed after its descriptor was authorized.')
  }
}

/** A resource opened and authorized by the resolver: read by position, with its status and identity. */
type AuthorizedCopySource = Pick<SessionExportSourceFile, 'read' | 'status' | 'exactIdentity'>

interface CopyOptions {
  readonly destinationOffset?: number
  readonly signal?: AbortSignal
}

/**
 * Copies `source` from its start into `destination` from `destinationOffset`, and answers the
 * bytes copied. With `expected`, exactly `expected.size` bytes are copied and `verify` proves the
 * source unchanged once they are.
 */
async function copyByPosition(
  source: Pick<SessionExportSourceFile, 'read'>,
  destination: Pick<ExclusiveFileHandle, 'write'>,
  options: CopyOptions,
  expected: { readonly size: number; readonly verify: () => Promise<void> } | null,
) {
  const buffer = Buffer.allocUnsafe(COPY_BUFFER_BYTES)
  let readPosition = 0
  const destinationOffset = options.destinationOffset ?? 0
  if (!Number.isSafeInteger(destinationOffset) || destinationOffset < 0) {
    throw new Error('Export resource destination offset is invalid.')
  }
  let writePosition = destinationOffset
  while (true) {
    throwIfCopyAborted(options.signal)
    const remaining = expected ? expected.size - readPosition : buffer.length
    if (expected && remaining === 0) {
      const bytesRead = await source.read(buffer, 0, 1, readPosition)
      if (bytesRead !== 0) throw new Error('Export resource grew while it was being copied.')
      await expected.verify()
      return writePosition - destinationOffset
    }
    const bytesRead = await source.read(buffer, 0, Math.min(buffer.length, remaining), readPosition)
    if (bytesRead === 0) {
      if (expected) throw new Error('Export resource shrank while it was being copied.')
      return writePosition - destinationOffset
    }
    readPosition += bytesRead
    let writtenFromChunk = 0
    while (writtenFromChunk < bytesRead) {
      throwIfCopyAborted(options.signal)
      const bytesWritten = await destination.write(
        buffer,
        writtenFromChunk,
        bytesRead - writtenFromChunk,
        writePosition,
      )
      if (bytesWritten === 0) throw new Error('Export resource write made no progress.')
      writtenFromChunk += bytesWritten
      writePosition += bytesWritten
    }
  }
}

/** Copies the whole of `source` into `destination`; answers the bytes copied. */
export function copyFileHandles(
  source: Pick<SessionExportSourceFile, 'read'>,
  destination: Pick<ExclusiveFileHandle, 'write'>,
  options: CopyOptions = {},
) {
  throwIfCopyAborted(options.signal)
  return copyByPosition(source, destination, options, null)
}

/**
 * Copies an authorized resource into `destination`. It must keep the size and identity it was
 * authorized with from before the first byte to after the last.
 */
export async function copyAuthorizedResource(
  source: AuthorizedCopySource,
  destination: Pick<ExclusiveFileHandle, 'write'>,
  options: CopyOptions & { readonly expectedSize: number; readonly expectedIdentity: FileIdentity },
) {
  if (!Number.isSafeInteger(options.expectedSize) || options.expectedSize < 0) {
    throw new Error('Export resource size authorization is invalid.')
  }
  const expected = { size: options.expectedSize, identity: options.expectedIdentity }
  throwIfCopyAborted(options.signal)
  await assertAuthorizedSource(source, expected)
  return copyByPosition(source, destination, options, {
    size: expected.size,
    verify: () => assertAuthorizedSource(source, expected),
  })
}
