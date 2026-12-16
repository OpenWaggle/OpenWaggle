import type { InlineVisualizationReadResult } from '@shared/types/inline-visualization'
import { Layer } from 'effect'
import * as Effect from 'effect/Effect'
import { appPaths } from '../desktop-shell/app-paths'
import {
  InlineVisualizationService,
  type InlineVisualizationServiceShape,
} from '../ports/inline-visualization-service'
import { isPathInsideDirectory } from '../utils/project-path-validation'
import {
  commitDeletionTombstone,
  InvalidVisualizationPathError,
  prepareVisualizationSession,
  recoverVisualizationSessionForSource,
  rollbackDeletionTombstone,
  sessionDirectory,
  stageVisualizationSessionDeletion,
} from './filesystem-inline-visualization-deletion'
import { platformPath } from '../platform/platform-services'
import {
  linkStatus,
  openGuardedFile,
  type ProtectedFileHandle,
} from './protected-files/protected-files'
import { withFileSystem } from '../platform/platform-file-errors'

const VISUALIZATION_FILENAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*\.html$/
const MAX_VISUALIZATION_SOURCE_BYTES = 5 * 1024 * 1024
const INITIAL_VISUALIZATION_READ_BYTES = 64 * 1024
const READ_BUFFER_GROWTH_FACTOR = 2

/**
 * The source's path and the identity of the file there, when it lies inside one of the authorized
 * roots with no link from the root down to it. With no link below the root, the path is inside
 * the root's real folder; the opened descriptor must then be that same file. The statuses are in
 * the numbers the opened descriptor's status uses, so the two compare.
 */
async function resolveAuthorizedSource(sourcePath: string, authorizedRoots: readonly string[]) {
  const path = platformPath()
  if (!path.isAbsolute(sourcePath)) return null
  const normalizedSourcePath = path.normalize(sourcePath)

  const lexicalRoot = authorizedRoots
    .map((root) => path.resolve(root))
    .find((root) => isPathInsideDirectory(root, normalizedSourcePath))
  if (!lexicalRoot) return null

  const rootStatus = await linkStatus(lexicalRoot)
  if (rootStatus.kind !== 'directory') return null
  const relativeSourcePath = path.relative(lexicalRoot, normalizedSourcePath)
  let currentPath = lexicalRoot
  let sourceStatus = rootStatus
  for (const segment of relativeSourcePath.split(path.sep)) {
    if (!segment) continue
    currentPath = path.join(currentPath, segment)
    sourceStatus = await linkStatus(currentPath)
    if (sourceStatus.kind === 'symbolic-link') return null
  }
  if (sourceStatus.kind !== 'file') return null
  return {
    sourcePath: normalizedSourcePath,
    device: sourceStatus.device,
    inode: sourceStatus.inode,
  }
}

async function resolveSessionSource(
  userDataPath: string,
  input: Parameters<InlineVisualizationServiceShape['readSource']>[0],
) {
  if (!input.readOnly) {
    await recoverVisualizationSessionForSource(userDataPath, input.sessionId, input.sourcePath)
  }
  return resolveAuthorizedSource(input.sourcePath, [
    sessionDirectory(userDataPath, input.sessionId),
    ...input.workspaceRoots,
  ])
}

async function readVisualizationSource(sourceHandle: ProtectedFileHandle, initialSize: number) {
  const maximumReadBytes = MAX_VISUALIZATION_SOURCE_BYTES + 1
  let buffer = Buffer.allocUnsafe(
    Math.min(maximumReadBytes, Math.max(INITIAL_VISUALIZATION_READ_BYTES, initialSize + 1)),
  )
  let totalBytesRead = 0
  while (true) {
    if (totalBytesRead === buffer.length) {
      if (buffer.length === maximumReadBytes) break
      const expanded = Buffer.allocUnsafe(
        Math.min(maximumReadBytes, buffer.length * READ_BUFFER_GROWTH_FACTOR),
      )
      buffer.copy(expanded, 0, 0, totalBytesRead)
      buffer = expanded
    }
    const bytesRead = await sourceHandle.read(
      buffer,
      totalBytesRead,
      buffer.length - totalBytesRead,
      totalBytesRead,
    )
    if (bytesRead === 0) break
    totalBytesRead += bytesRead
  }
  if (totalBytesRead > MAX_VISUALIZATION_SOURCE_BYTES) return null
  return buffer.subarray(0, totalBytesRead).toString('utf8')
}

export function makeFilesystemInlineVisualizationService(
  userDataPath: string,
  dependencies: {
    readonly beforeSourceOpen?: () => Promise<void>
    readonly beforeSourceRead?: () => Promise<void>
  } = {},
) {
  const path = platformPath()
  return {
    prepareSession: (sessionId) =>
      Effect.tryPromise({
        try: () => prepareVisualizationSession(userDataPath, sessionId),
        catch: (cause) => (cause instanceof Error ? cause : new Error(String(cause))),
      }),
    deleteSession: (sessionId) =>
      Effect.tryPromise({
        try: async () => {
          await withFileSystem((fs) =>
            fs.remove(sessionDirectory(userDataPath, sessionId), { recursive: true, force: true }),
          )
        },
        catch: (cause) => (cause instanceof Error ? cause : new Error(String(cause))),
      }),
    stageSessionDeletion: (sessionId) =>
      Effect.tryPromise({
        try: async () => {
          const { staged, tombstone, directory } = await stageVisualizationSessionDeletion(
            userDataPath,
            sessionId,
          )
          return {
            commit: Effect.tryPromise({
              try: () => commitDeletionTombstone(tombstone, directory, staged),
              catch: (cause) => (cause instanceof Error ? cause : new Error(String(cause))),
            }),
            rollback: Effect.tryPromise({
              try: () => rollbackDeletionTombstone(tombstone, directory, staged),
              catch: (cause) => (cause instanceof Error ? cause : new Error(String(cause))),
            }),
          }
        },
        catch: (cause) => (cause instanceof Error ? cause : new Error(String(cause))),
      }),
    readSource: (input) =>
      Effect.promise(async () => {
        try {
          const filename = path.basename(input.sourcePath)
          if (!VISUALIZATION_FILENAME_PATTERN.test(filename)) {
            return {
              status: 'unavailable',
              reason: 'invalid-path',
            } satisfies InlineVisualizationReadResult
          }
          const resolved = await resolveSessionSource(userDataPath, input)
          if (!resolved) {
            return {
              status: 'unavailable',
              reason: 'invalid-path',
            } satisfies InlineVisualizationReadResult
          }
          await dependencies.beforeSourceOpen?.()
          const sourceHandle = await openGuardedFile(resolved.sourcePath)
          try {
            const openedStatus = await sourceHandle.status()
            if (
              openedStatus.kind !== 'file' ||
              openedStatus.device !== resolved.device ||
              openedStatus.inode !== resolved.inode
            ) {
              return {
                status: 'unavailable',
                reason: 'invalid-path',
              } satisfies InlineVisualizationReadResult
            }
            if (openedStatus.size > MAX_VISUALIZATION_SOURCE_BYTES) {
              return {
                status: 'unavailable',
                reason: 'too-large',
              } satisfies InlineVisualizationReadResult
            }
            await dependencies.beforeSourceRead?.()
            const contents = await readVisualizationSource(sourceHandle, openedStatus.size)
            if (contents === null) {
              return {
                status: 'unavailable',
                reason: 'too-large',
              } satisfies InlineVisualizationReadResult
            }
            return {
              status: 'loaded',
              contents,
              sizeBytes: Buffer.byteLength(contents),
            } satisfies InlineVisualizationReadResult
          } finally {
            await sourceHandle.close()
          }
        } catch (cause) {
          if (cause instanceof InvalidVisualizationPathError) {
            return {
              status: 'unavailable',
              reason: 'invalid-path',
            } satisfies InlineVisualizationReadResult
          }
          const code = cause instanceof Error && 'code' in cause ? cause.code : undefined
          return {
            status: 'unavailable',
            reason: code === 'ENOENT' ? 'missing' : 'read-failed',
          } satisfies InlineVisualizationReadResult
        }
      }),
  } satisfies InlineVisualizationServiceShape
}

export const FilesystemInlineVisualizationLive = Layer.effect(
  InlineVisualizationService,
  Effect.sync(() =>
    InlineVisualizationService.of(makeFilesystemInlineVisualizationService(appPaths.userData())),
  ),
)
