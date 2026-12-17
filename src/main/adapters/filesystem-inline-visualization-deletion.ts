import type { SessionId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Option from 'effect/Option'
import * as Path from 'effect/Path'
import { platformPath, runPlatformEffect } from '../platform/platform-services'
import { isPathInsideDirectory } from '../utils/project-path-validation'
import { isPlatformFailure, withFileSystem } from '../platform/platform-file-errors'

const VISUALIZATIONS_DIRECTORY = 'visualizations'
const SESSION_DIRECTORY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]*$/
const DELETION_TOMBSTONE_MARKER = '.deleting-'
const activeDeletionDirectories = new Set<string>()
const sessionDirectoryLocks = new Map<string, Promise<void>>()

export class InvalidVisualizationPathError extends Error {}

export function sessionDirectory(userDataPath: string, sessionId: SessionId) {
  const path = platformPath()
  if (!SESSION_DIRECTORY_PATTERN.test(String(sessionId))) {
    throw new InvalidVisualizationPathError('Invalid visualization session identifier')
  }
  return path.join(userDataPath, VISUALIZATIONS_DIRECTORY, String(sessionId))
}

/** `lstat` answers `SymbolicLink` for a link, so a link to a folder is not one. */
function isNotRealDirectory(info: FileSystem.File.Info) {
  return info.type !== 'Directory'
}

function recoverDeletionTombstone(directory: string) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const visualizationsDirectory = path.dirname(directory)
    const tombstonePrefix = `.${path.basename(directory)}${DELETION_TOMBSTONE_MARKER}`
    const tombstones = (yield* fs.readDirectory(visualizationsDirectory))
      .filter((name) => name.startsWith(tombstonePrefix))
      .map((name) => path.join(visualizationsDirectory, name))
    if (tombstones.length === 0) return
    if (tombstones.length > 1) {
      return yield* Effect.fail(
        new InvalidVisualizationPathError('Multiple visualization deletion tombstones exist'),
      )
    }
    const existing = yield* fs.lstat(directory).pipe(
      Effect.as(true),
      Effect.catchIf(
        (error) => isPlatformFailure(error, 'NotFound'),
        () => Effect.succeed(false),
      ),
    )
    if (existing) {
      return yield* Effect.fail(
        new InvalidVisualizationPathError(
          'Visualization directory conflicts with a deletion tombstone',
        ),
      )
    }
    const tombstone = tombstones[0]
    if (!tombstone) return
    if (isNotRealDirectory(yield* fs.lstat(tombstone))) {
      return yield* Effect.fail(
        new InvalidVisualizationPathError('Invalid visualization deletion tombstone'),
      )
    }
    yield* fs.rename(tombstone, directory)
  })
}

/** Checks that `directory` is a real folder, not a link to one. */
function assertManagedDirectory(directory: string, message: string) {
  return FileSystem.FileSystem.use((fs) => fs.lstat(directory)).pipe(
    Effect.flatMap((info) =>
      isNotRealDirectory(info)
        ? Effect.fail(new InvalidVisualizationPathError(message))
        : Effect.void,
    ),
  )
}

async function withSessionDirectoryLock<T>(directory: string, operation: () => Promise<T>) {
  const previous = sessionDirectoryLocks.get(directory) ?? Promise.resolve()
  const gate = Promise.withResolvers<void>()
  sessionDirectoryLocks.set(directory, gate.promise)
  await previous
  try {
    return await operation()
  } finally {
    gate.resolve()
    if (sessionDirectoryLocks.get(directory) === gate.promise) {
      sessionDirectoryLocks.delete(directory)
    }
  }
}

export async function commitDeletionTombstone(
  tombstone: string,
  directory: string,
  staged: boolean,
) {
  if (!staged) return
  try {
    await withFileSystem((fs) => fs.remove(tombstone, { recursive: true, force: true }))
  } finally {
    activeDeletionDirectories.delete(directory)
  }
}

export async function rollbackDeletionTombstone(
  tombstone: string,
  directory: string,
  staged: boolean,
) {
  if (!staged) return
  await withFileSystem((fs) => fs.rename(tombstone, directory))
  activeDeletionDirectories.delete(directory)
}

export async function prepareVisualizationSession(userDataPath: string, sessionId: SessionId) {
  const path = platformPath()
  const directory = sessionDirectory(userDataPath, sessionId)
  return withSessionDirectoryLock(directory, () =>
    runPlatformEffect(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const visualizationsDirectory = path.dirname(directory)
        yield* fs.makeDirectory(visualizationsDirectory, { recursive: true })
        yield* assertManagedDirectory(visualizationsDirectory, 'Invalid visualization storage root')
        if (activeDeletionDirectories.has(directory)) {
          return yield* Effect.fail(
            new InvalidVisualizationPathError('Visualization session deletion is in progress'),
          )
        }
        yield* recoverDeletionTombstone(directory)
        yield* fs.makeDirectory(directory, { recursive: true })
        yield* assertManagedDirectory(directory, 'Invalid visualization session directory')
        return directory
      }),
    ),
  )
}

export async function recoverVisualizationSessionForSource(
  userDataPath: string,
  sessionId: SessionId,
  sourcePath: string,
) {
  const path = platformPath()
  const directory = sessionDirectory(userDataPath, sessionId)
  if (!isPathInsideDirectory(directory, path.normalize(sourcePath))) return
  await withSessionDirectoryLock(directory, () =>
    runPlatformEffect(
      Effect.gen(function* () {
        if (activeDeletionDirectories.has(directory)) {
          return yield* Effect.fail(
            new InvalidVisualizationPathError('Visualization session deletion is in progress'),
          )
        }
        const fs = yield* FileSystem.FileSystem
        const visualizationsDirectory = path.dirname(directory)
        const rootStats = yield* fs.lstat(visualizationsDirectory).pipe(
          Effect.map(Option.some),
          Effect.catchIf(
            (error) => isPlatformFailure(error, 'NotFound'),
            () => Effect.succeed(Option.none()),
          ),
        )
        if (Option.isNone(rootStats)) return
        if (isNotRealDirectory(rootStats.value)) {
          return yield* Effect.fail(
            new InvalidVisualizationPathError('Invalid visualization storage root'),
          )
        }
        yield* recoverDeletionTombstone(directory)
      }),
    ),
  )
}

export async function stageVisualizationSessionDeletion(
  userDataPath: string,
  sessionId: SessionId,
) {
  const path = platformPath()
  const directory = sessionDirectory(userDataPath, sessionId)
  const stagedDeletion = await withSessionDirectoryLock(directory, async () => {
    if (activeDeletionDirectories.has(directory)) {
      throw new InvalidVisualizationPathError(
        'Visualization session deletion is already in progress',
      )
    }
    const tombstone = path.join(
      path.dirname(directory),
      `.${path.basename(directory)}${DELETION_TOMBSTONE_MARKER}${globalThis.crypto.randomUUID()}`,
    )
    activeDeletionDirectories.add(directory)
    try {
      await withFileSystem((fs) => fs.rename(directory, tombstone))
      return { staged: true, tombstone }
    } catch (cause) {
      activeDeletionDirectories.delete(directory)
      if (!isPlatformFailure(cause, 'NotFound')) throw cause
      return { staged: false, tombstone }
    }
  })
  return { ...stagedDeletion, directory }
}
