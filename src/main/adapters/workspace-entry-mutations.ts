import type {
  WorkspaceEntryCreateInput,
  WorkspaceEntryMutationInput,
  WorkspaceEntryMutationResult,
} from '@shared/types/workspace-files'
import { errorCode } from '@shared/utils/node-error'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Option from 'effect/Option'
import * as Path from 'effect/Path'
import type { PlatformError } from 'effect/PlatformError'
import { osShell } from '../desktop-shell/os-shell'
import { runPlatformEffect } from '../platform/platform-services'
import { isPathInsideDirectory } from '../utils/project-path-validation'
import {
  removeWorkspaceDocumentSessions,
  retargetWorkspaceDocumentSessions,
} from './workspace-document-sessions'
import {
  resolveExistingWorkspaceEntry,
  resolveNewWorkspaceEntry,
  type WorkspaceEntryStats,
  workspaceEntryStats,
} from './workspace-file-paths'
import { withWorkspacePathLocks } from './workspace-path-locks'

type ProjectWorkspaceEntryMutationResult = WorkspaceEntryMutationResult & {
  readonly projectRoot: string
}

/** `effect`'s value, or `fallback` when the path it reads does not exist. */
function orWhenNotFound<A, B>(effect: Effect.Effect<A, PlatformError>, fallback: B) {
  return effect.pipe(
    Effect.catch((error) =>
      error.reason._tag === 'NotFound' ? Effect.succeed(fallback) : Effect.fail(error),
    ),
  )
}

function withFileSystem<A, E>(
  use: (fs: FileSystem.FileSystem) => Effect.Effect<A, E, FileSystem.FileSystem | Path.Path>,
) {
  return runPlatformEffect(Effect.flatMap(Effect.service(FileSystem.FileSystem), use))
}

async function removeExistingDestination(targetPath: string, overwrite: boolean | undefined) {
  const exists = await withFileSystem((fs) =>
    orWhenNotFound(Effect.as(fs.lstat(targetPath), true), false),
  )
  if (!exists) return
  if (!overwrite) throw new Error('The destination already exists.')
  await osShell.trashItem(targetPath).catch((error: unknown) => {
    if (errorCode(error) !== 'ENOENT') throw error
  })
}

function destinationRefersToSource(
  targetPath: string,
  source: { readonly stats: Pick<WorkspaceEntryStats, 'dev' | 'ino'> },
) {
  return withFileSystem((fs) =>
    orWhenNotFound(
      Effect.map(fs.stat(targetPath), (info) => {
        const targetStats = workspaceEntryStats(info)
        return targetStats.dev === source.stats.dev && targetStats.ino === source.stats.ino
      }),
      false,
    ),
  )
}

/**
 * Whether the destination is the source or one of its folders, by file identity. FileSystem's
 * realPath keeps the case it was given on macOS (Node's JavaScript realpath, not realpath(3)), so
 * `SRC` would not compare equal to `src` on a case-insensitive volume by path.
 */
function destinationContainsSource(targetPath: string, sourcePath: string) {
  return withFileSystem((fs) =>
    Effect.gen(function* () {
      const path = yield* Effect.service(Path.Path)
      const target = yield* orWhenNotFound(
        Effect.map(fs.stat(targetPath), Option.some),
        Option.none(),
      )
      if (Option.isNone(target) || target.value.type !== 'Directory') return false
      const targetStats = workspaceEntryStats(target.value)
      let current = sourcePath
      while (true) {
        const stats = workspaceEntryStats(yield* fs.stat(current))
        if (stats.dev === targetStats.dev && stats.ino === targetStats.ino) return true
        const parent = path.dirname(current)
        if (parent === current) return false
        current = parent
      }
    }),
  )
}

function renameCaseOnly(sourcePath: string, targetPath: string) {
  return runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const temporaryPath = path.join(
        path.dirname(sourcePath),
        `.openwaggle-case-rename-${globalThis.crypto.randomUUID()}.tmp`,
      )
      yield* fs.rename(sourcePath, temporaryPath)
      yield* fs
        .rename(temporaryPath, targetPath)
        .pipe(Effect.tapError(() => Effect.ignore(fs.rename(temporaryPath, sourcePath))))
    }),
  )
}

function validateDistinctDestination(input: {
  readonly operation: 'moved' | 'duplicated'
  readonly sourcePath: string
  readonly targetPath: string
  readonly sourceIsDirectory: boolean
}) {
  if (input.sourcePath === input.targetPath) throw new Error('Choose a different destination path.')
  if (input.sourcePath.startsWith(`${input.targetPath}/`)) {
    throw new Error('The destination cannot contain the source entry.')
  }
  if (input.sourceIsDirectory && input.targetPath.startsWith(`${input.sourcePath}/`)) {
    throw new Error(`A directory cannot be ${input.operation} inside itself.`)
  }
}

function validateCanonicalDirectoryDestination(input: {
  readonly operation: 'moved' | 'duplicated'
  readonly sourcePath: string
  readonly targetPath: string
  readonly sourceIsDirectory: boolean
}) {
  if (
    input.sourceIsDirectory &&
    input.sourcePath !== input.targetPath &&
    input.sourcePath.toLowerCase() !== input.targetPath.toLowerCase() &&
    isPathInsideDirectory(input.sourcePath, input.targetPath)
  ) {
    throw new Error(`A directory cannot be ${input.operation} inside itself.`)
  }
}

export async function createWorkspaceEntry(input: WorkspaceEntryCreateInput) {
  const target = await resolveNewWorkspaceEntry(input)
  await withWorkspacePathLocks([target.targetPath], async () => {
    await withFileSystem((fs) =>
      input.kind === 'directory'
        ? fs.makeDirectory(target.targetPath)
        : Effect.scoped(Effect.asVoid(fs.open(target.targetPath, { flag: 'wx' }))),
    )
  })
  const result: ProjectWorkspaceEntryMutationResult = {
    path: target.relativePath,
    projectRoot: target.projectRoot,
  }
  return result
}

export async function moveWorkspaceEntry(input: WorkspaceEntryMutationInput) {
  if (!input.targetPath) throw new Error('A destination path is required.')
  const [source, target] = await Promise.all([
    resolveExistingWorkspaceEntry(input),
    resolveNewWorkspaceEntry({
      projectPath: input.projectPath,
      path: input.targetPath,
    }),
  ])
  return withWorkspacePathLocks<ProjectWorkspaceEntryMutationResult>(
    [source.realPath, target.targetPath],
    async () => {
      validateDistinctDestination({
        operation: 'moved',
        sourcePath: source.relativePath,
        targetPath: target.relativePath,
        sourceIsDirectory: source.stats.type === 'Directory',
      })
      validateCanonicalDirectoryDestination({
        operation: 'moved',
        sourcePath: source.realPath,
        targetPath: target.targetPath,
        sourceIsDirectory: source.stats.type === 'Directory',
      })
      if (await destinationRefersToSource(target.targetPath, source)) {
        if (
          source.realPath !== target.targetPath &&
          source.realPath.toLowerCase() === target.targetPath.toLowerCase()
        ) {
          await renameCaseOnly(source.realPath, target.targetPath)
          retargetWorkspaceDocumentSessions(
            source.projectRoot,
            source.relativePath,
            target.relativePath,
          )
          return {
            path: target.relativePath,
            previousPath: source.relativePath,
            projectRoot: source.projectRoot,
          }
        }
        throw new Error('The destination refers to the source entry.')
      }
      if (await destinationContainsSource(target.targetPath, source.realPath)) {
        throw new Error('The destination cannot contain the source entry.')
      }
      await removeExistingDestination(target.targetPath, input.overwrite)
      await withFileSystem((fs) => fs.rename(source.realPath, target.targetPath))
      retargetWorkspaceDocumentSessions(
        source.projectRoot,
        source.relativePath,
        target.relativePath,
      )
      return {
        path: target.relativePath,
        previousPath: source.relativePath,
        projectRoot: source.projectRoot,
      }
    },
  )
}

export async function duplicateWorkspaceEntry(input: WorkspaceEntryMutationInput) {
  if (!input.targetPath) throw new Error('A destination path is required.')
  const [source, target] = await Promise.all([
    resolveExistingWorkspaceEntry(input),
    resolveNewWorkspaceEntry({
      projectPath: input.projectPath,
      path: input.targetPath,
    }),
  ])
  return withWorkspacePathLocks<ProjectWorkspaceEntryMutationResult>(
    [source.realPath, target.targetPath],
    async () => {
      validateDistinctDestination({
        operation: 'duplicated',
        sourcePath: source.relativePath,
        targetPath: target.relativePath,
        sourceIsDirectory: source.stats.type === 'Directory',
      })
      validateCanonicalDirectoryDestination({
        operation: 'duplicated',
        sourcePath: source.realPath,
        targetPath: target.targetPath,
        sourceIsDirectory: source.stats.type === 'Directory',
      })
      if (await destinationRefersToSource(target.targetPath, source)) {
        throw new Error('A file cannot be duplicated onto itself.')
      }
      if (await destinationContainsSource(target.targetPath, source.realPath)) {
        throw new Error('The destination cannot contain the source entry.')
      }
      await removeExistingDestination(target.targetPath, input.overwrite)
      await withFileSystem((fs) =>
        fs.copy(source.realPath, target.targetPath, { overwrite: false }),
      )
      return {
        path: target.relativePath,
        previousPath: source.relativePath,
        projectRoot: source.projectRoot,
      }
    },
  )
}

export async function trashWorkspaceEntry(input: WorkspaceEntryMutationInput) {
  const source = await resolveExistingWorkspaceEntry(input)
  return withWorkspacePathLocks<ProjectWorkspaceEntryMutationResult>(
    [source.realPath],
    async () => {
      await osShell.trashItem(source.realPath)
      removeWorkspaceDocumentSessions(source.projectRoot, source.relativePath)
      return { path: source.relativePath, projectRoot: source.projectRoot }
    },
  )
}
