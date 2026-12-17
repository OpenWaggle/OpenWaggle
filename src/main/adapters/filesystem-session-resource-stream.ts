import { settledValue } from '@shared/utils/all-in-order'
import { platformPath, runPlatformEffect } from '../platform/platform-services'
import { realPathAsStored } from './filesystem/real-path-as-stored'
import {
  linkStatus,
  openGuardedFile,
  type ProtectedFileHandle,
  type ProtectedFileStatus,
} from './protected-files/protected-files'

const RESOURCE_STREAM_CHUNK_SIZE_BYTES = 64 * 1_024

function isWithinRoot(root: string, candidate: string) {
  const path = platformPath()
  const relative = path.relative(root, candidate)
  return relative.length > 0 && !relative.startsWith(`..${path.sep}`) && relative !== '..'
}

/** The resource root: as configured, and its real path (resolved once by the store). */
export interface ManagedResourceRoot {
  readonly lexical: string
  readonly real: string
}

interface ManagedPathIdentity {
  readonly path: string
  readonly device: number
  readonly inode: number
  readonly kind: 'directory' | 'file'
}

function sameIdentity(
  expected: Pick<ManagedPathIdentity, 'device' | 'inode'>,
  actual: Pick<ProtectedFileStatus, 'device' | 'inode'>,
) {
  return expected.device === actual.device && expected.inode === actual.inode
}

/**
 * The managed file's path under the root's real path. A path the store handed out is already
 * there, or under the root as configured; only another spelling of it is resolved.
 */
async function managedRealPath(root: ManagedResourceRoot, managedPath: string) {
  const path = platformPath()
  const lexicalPath = path.resolve(managedPath)
  if (isWithinRoot(root.real, lexicalPath)) return lexicalPath
  const lexicalRoot = path.resolve(root.lexical)
  if (isWithinRoot(lexicalRoot, lexicalPath)) {
    return path.join(root.real, path.relative(lexicalRoot, lexicalPath))
  }
  const realPath = await runPlatformEffect(realPathAsStored(managedPath))
  if (!isWithinRoot(root.real, realPath)) {
    throw new Error('Session resource path escapes the managed resource directory.')
  }
  return realPath
}

/**
 * The status of each path itself, read at once and answered in order, as if each were read in
 * turn: the first failure in `paths` is the one thrown. The numbers are those the opened
 * descriptor's status uses, so the two compare.
 */
async function linkStatuses(paths: readonly string[]) {
  const outcomes = await Promise.allSettled(paths.map((candidate) => linkStatus(candidate)))
  return outcomes.map((outcome) => settledValue(outcome))
}

/** Each folder from the root to the file, and the file, none of them a link. */
async function captureManagedPathIdentities(realRoot: string, realPath: string) {
  const path = platformPath()
  const segments = path.relative(realRoot, realPath).split(path.sep).filter(Boolean)
  const paths = [realRoot]
  for (const segment of segments) paths.push(path.join(paths.at(-1) ?? realRoot, segment))
  const statuses = await linkStatuses(paths)
  return statuses.map((status, index) => {
    const kind = index === segments.length ? 'file' : 'directory'
    if (status.kind !== kind) {
      throw new Error(`Session resource path contains an invalid managed ${kind}.`)
    }
    const identity: ManagedPathIdentity = {
      path: paths[index] ?? realRoot,
      device: status.device,
      inode: status.inode,
      kind,
    }
    return identity
  })
}

async function assertManagedPathIdentitiesUnchanged(identities: readonly ManagedPathIdentity[]) {
  const statuses = await linkStatuses(identities.map((identity) => identity.path))
  for (const [index, status] of statuses.entries()) {
    const identity = identities[index]
    if (!identity || status.kind !== identity.kind || !sameIdentity(identity, status)) {
      throw new Error('Session resource path changed while its file was being opened.')
    }
  }
}

/**
 * Opens a managed resource file to read, without following a link in its place, and proves the
 * descriptor is the file each folder from the root led to, before and after opening it.
 */
export async function openManagedSessionResourceFile(
  root: ManagedResourceRoot,
  managedPath: string,
) {
  const realPath = await managedRealPath(root, managedPath)
  const identities = await captureManagedPathIdentities(root.real, realPath)
  const expectedFile = identities.at(-1)
  if (!expectedFile) throw new Error('Session resource path has no managed file.')
  const handle = await openGuardedFile(realPath)
  try {
    const opened = await handle.status()
    if (opened.kind !== 'file' || !sameIdentity(expectedFile, opened)) {
      throw new Error('Session resource file changed while it was being opened.')
    }
    await assertManagedPathIdentitiesUnchanged(identities)
    return handle
  } catch (cause) {
    await handle.close().catch(() => {})
    throw cause
  }
}

/** The whole file, read from its start to its end. */
export async function readWholeSessionResource(handle: ProtectedFileHandle) {
  const chunks: Uint8Array[] = []
  let position = 0
  let chunkSize = Math.max((await handle.status()).size, RESOURCE_STREAM_CHUNK_SIZE_BYTES)
  while (true) {
    const chunk = Buffer.allocUnsafe(chunkSize)
    const bytesRead = await handle.read(chunk, 0, chunk.byteLength, position)
    if (bytesRead === 0) break
    chunks.push(chunk.subarray(0, bytesRead))
    position += bytesRead
    chunkSize = RESOURCE_STREAM_CHUNK_SIZE_BYTES
  }
  return chunks.length === 1 && chunks[0] ? chunks[0] : Buffer.concat(chunks)
}

/** The open file as a web stream of 64 KiB chunks; the file closes at its end or on cancel. */
export function sessionResourceStream(handle: ProtectedFileHandle) {
  let closed = false
  let position = 0
  async function close() {
    if (closed) return
    closed = true
    await handle.close().catch(() => {})
  }
  return new ReadableStream<Uint8Array>({
    pull: async (controller) => {
      try {
        const chunk = new Uint8Array(RESOURCE_STREAM_CHUNK_SIZE_BYTES)
        const bytesRead = await handle.read(chunk, 0, chunk.byteLength, position)
        if (bytesRead === 0) {
          await close()
          controller.close()
          return
        }
        position += bytesRead
        controller.enqueue(bytesRead === chunk.byteLength ? chunk : chunk.slice(0, bytesRead))
      } catch (cause) {
        await close()
        controller.error(cause)
      }
    },
    cancel: close,
  })
}
