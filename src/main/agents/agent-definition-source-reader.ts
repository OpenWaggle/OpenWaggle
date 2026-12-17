import { realPathAsStored } from '../adapters/filesystem/real-path-as-stored'
import { sameFileIdentity } from '../adapters/filesystem/file-identity'
import {
  linkStatus,
  openGuardedFile,
  type ProtectedFileHandle,
  type ProtectedFileStatus,
} from '../adapters/protected-files/protected-files'
import { isPathInsideDirectory } from '../utils/project-path-validation'
import { platformPath, runPlatformEffect } from '../platform/platform-services'

export const MAX_AGENT_DEFINITION_SOURCE_BYTES = 1024 * 1024
/** Decodes a definition as `Buffer.toString('utf8')` did: a byte order mark is kept. */
const SOURCE_DECODER = new TextDecoder('utf-8', { ignoreBOM: true })

function isSymlinkLoop(error: unknown) {
  return error instanceof Error && 'code' in error && error.code === 'ELOOP'
}

function sourceCandidate(input: {
  readonly sourcePath: string
  readonly containingDirectory?: string
}) {
  const path = platformPath()
  if (input.containingDirectory && path.isAbsolute(input.sourcePath)) {
    throw new Error('Referenced Agent definition files must use a relative path.')
  }
  return input.containingDirectory
    ? path.resolve(input.containingDirectory, input.sourcePath)
    : path.resolve(input.sourcePath)
}

async function openSource(candidate: string, containingDirectory?: string) {
  try {
    return await openGuardedFile(candidate)
  } catch (error) {
    if (containingDirectory && isSymlinkLoop(error)) {
      throw new Error('Referenced Agent definition file escapes its selected directory.', {
        cause: error,
      })
    }
    throw error
  }
}

async function canonicalSourcePath(candidate: string, containingDirectory?: string) {
  const canonical = await runPlatformEffect(realPathAsStored(candidate))
  if (!containingDirectory) return canonical
  const canonicalDirectory = await runPlatformEffect(realPathAsStored(containingDirectory))
  if (!isPathInsideDirectory(canonicalDirectory, canonical)) {
    throw new Error('Referenced Agent definition file escapes its selected directory.')
  }
  return canonical
}

async function authorizeSource(
  handle: ProtectedFileHandle,
  candidate: string,
  containingDirectory?: string,
) {
  const stats = await handle.status()
  if (stats.kind !== 'file') throw new Error('Agent definition source must be a regular file.')
  if (stats.size > MAX_AGENT_DEFINITION_SOURCE_BYTES) {
    throw new Error('Agent definition source exceeds the 1 MiB size limit.')
  }
  const canonical = await canonicalSourcePath(candidate, containingDirectory)
  // The canonical path has no link left in it, so its own status is the file's.
  const linkedStats = await linkStatus(canonical)
  if (!sameFileIdentity(stats, linkedStats)) {
    throw new Error('Agent definition source changed while it was being authorized.')
  }
  return { canonical, stats }
}

/**
 * Up to one byte more than the size limit, read from the start of the open file, so a caller
 * tells a file at the limit from a larger one.
 */
export async function readCappedAgentDefinitionSource(handle: ProtectedFileHandle) {
  const bytes = new Uint8Array(MAX_AGENT_DEFINITION_SOURCE_BYTES + 1)
  let bytesRead = 0
  while (bytesRead < bytes.byteLength) {
    const read = await handle.read(bytes, bytesRead, bytes.byteLength - bytesRead, bytesRead)
    if (read === 0) break
    bytesRead += read
  }
  return { bytes, bytesRead, text: () => SOURCE_DECODER.decode(bytes.subarray(0, bytesRead)) }
}

function verifySourceUnchanged(
  initialStats: ProtectedFileStatus,
  finalStats: ProtectedFileStatus,
  bytesRead: number,
) {
  if (
    bytesRead > MAX_AGENT_DEFINITION_SOURCE_BYTES ||
    finalStats.size > MAX_AGENT_DEFINITION_SOURCE_BYTES
  ) {
    throw new Error('Agent definition source exceeds the 1 MiB size limit.')
  }
  if (
    !sameFileIdentity(initialStats, finalStats) ||
    bytesRead !== initialStats.size ||
    finalStats.size !== initialStats.size
  ) {
    throw new Error('Agent definition source changed while it was being read.')
  }
}

export async function readBoundedAgentDefinitionSource(input: {
  readonly sourcePath: string
  readonly containingDirectory?: string
  /** Test seam for proving that reads remain bound after pathname validation. */
  readonly beforeRead?: () => Promise<void>
}) {
  const candidate = sourceCandidate(input)
  const handle = await openSource(candidate, input.containingDirectory)
  try {
    const authorized = await authorizeSource(handle, candidate, input.containingDirectory)
    await input.beforeRead?.()
    const read = await readCappedAgentDefinitionSource(handle)
    const finalStats = await handle.status()
    verifySourceUnchanged(authorized.stats, finalStats, read.bytesRead)
    return { sourcePath: authorized.canonical, content: read.text() }
  } finally {
    await handle.close()
  }
}
