import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Option from 'effect/Option'
import * as Path from 'effect/Path'
import * as Result from 'effect/Result'
import { WorkspaceFileError } from '../errors'
import { realPathAsStored } from './filesystem/real-path-as-stored'
import { platformPathFor, runPlatformEffect } from '../platform/platform-services'
import { isPathInsideDirectory } from '../utils/project-path-validation'

/** What the workspace file operations read of an entry's metadata. */
export interface WorkspaceEntryStats {
  readonly type: FileSystem.File.Type
  readonly size: number
  /** Milliseconds since the epoch; 0 when the file system keeps no modification time. */
  readonly mtimeMs: number
  readonly mode: number
  readonly dev: bigint
  /** 0 when the file system reports none, as Node does. */
  readonly ino: bigint
}

export interface ResolvedWorkspaceEntry {
  readonly projectRoot: string
  readonly relativePath: string
  readonly realPath: string
  readonly stats: WorkspaceEntryStats
}

export interface ResolvedWorkspaceFile extends ResolvedWorkspaceEntry {
  readonly realFilePath: string
}

export interface ResolvedNewWorkspaceEntry {
  readonly projectRoot: string
  readonly relativePath: string
  readonly targetPath: string
}

export function workspaceEntryStats(info: FileSystem.File.Info) {
  const stats: WorkspaceEntryStats = {
    type: info.type,
    size: Number(info.size),
    mtimeMs: Option.match(info.mtime, { onNone: () => 0, onSome: (date) => date.getTime() }),
    mode: info.mode,
    dev: info.dev,
    ino: Option.getOrElse(info.ino, () => BigInt(0)),
  }
  return stats
}

export function workspaceFileError(operation: string, cause: unknown) {
  return new WorkspaceFileError({
    operation,
    message: cause instanceof Error ? cause.message : String(cause),
    cause,
  })
}

interface KnownProjectRoot {
  readonly projectRoot: string
  readonly dev: bigint
  readonly ino: bigint
}

/** Project roots already resolved, by the path they were asked for. */
const knownProjectRoots = new Map<string, KnownProjectRoot>()
const KNOWN_PROJECT_ROOT_LIMIT = 64

function sameDirectory(info: FileSystem.File.Info, known: KnownProjectRoot) {
  const stats = workspaceEntryStats(info)
  return stats.type === 'Directory' && stats.dev === known.dev && stats.ino === known.ino
}

/**
 * A project path's real directory. FileSystem.realPath lstats every component of the path (Node's
 * JavaScript realpath), and every workspace file operation resolves its root, so a root resolved
 * before is kept while the asked path and the kept root both still name the same directory, by
 * device and inode: two stats instead of a walk.
 */
export function workspaceProjectRoot(projectPath: string) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const trimmed = projectPath.trim()
    if (!path.isAbsolute(trimmed)) {
      return yield* Effect.fail(new Error('Project path must be absolute.'))
    }
    const known = knownProjectRoots.get(trimmed)
    if (known) {
      const [asked, kept] = yield* Effect.all([fs.stat(trimmed), fs.stat(known.projectRoot)], {
        concurrency: 'unbounded',
      }).pipe(Effect.orElseSucceed(() => [null, null] as const))
      if (asked && kept && sameDirectory(asked, known) && sameDirectory(kept, known)) {
        return known.projectRoot
      }
      knownProjectRoots.delete(trimmed)
    }
    const projectRoot = yield* realPathAsStored(trimmed)
    const stats = workspaceEntryStats(yield* fs.stat(projectRoot))
    if (stats.type !== 'Directory') {
      return yield* Effect.fail(new Error('Project path must be a directory.'))
    }
    // A file system without inode numbers (0) cannot tell two directories apart this way.
    if (stats.ino !== BigInt(0)) {
      if (knownProjectRoots.size >= KNOWN_PROJECT_ROOT_LIMIT) knownProjectRoots.clear()
      knownProjectRoots.set(trimmed, { projectRoot, dev: stats.dev, ino: stats.ino })
    }
    return projectRoot
  })
}

export function resolveWorkspaceProjectRoot(projectPath: string) {
  return runPlatformEffect(workspaceProjectRoot(projectPath))
}

export function normalizeWorkspaceRelativePath(relativePath: string) {
  const posix = platformPathFor('posix')
  const slashPath = relativePath.replaceAll('\\', '/').trim()
  if (!slashPath || posix.isAbsolute(slashPath)) {
    throw new Error('Workspace file path must be relative.')
  }
  const normalized = posix.normalize(slashPath)
  if (normalized === '..' || normalized.startsWith('../')) {
    throw new Error('Workspace file path cannot leave the project root.')
  }
  return normalized.replace(/^\.\//u, '')
}

/** `normalizeWorkspaceRelativePath` as an effect that fails with its error. */
function workspaceRelativePath(relativePath: string) {
  return Effect.try({
    try: () => normalizeWorkspaceRelativePath(relativePath),
    catch: (cause) => (cause instanceof Error ? cause : new Error(String(cause))),
  })
}

/**
 * The real path and metadata of `relativePath` below `projectRoot`, a real path. Each component
 * below the root is lstat'ed, as Node's JavaScript realpath (FileSystem.realPath) does for every
 * component of the whole path; only a path with a symbolic link in it goes through
 * realPathAsStored, so a link's target compares with the root in the case the volume stores. The
 * last lstat is the candidate's own, and without a link it is the real file's stat too.
 */
function realEntryBelow(projectRoot: string, relativePath: string) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const candidatePath = path.resolve(projectRoot, relativePath)
    const segments = relativePath === '.' ? [] : relativePath.split('/')
    const prefixes = segments.map((_, index) =>
      path.join(projectRoot, ...segments.slice(0, index + 1)),
    )
    // Every component at once, then read in order: what follows a link or a failure is ignored.
    const lstats = yield* Effect.forEach(prefixes, (prefix) => Effect.result(fs.lstat(prefix)), {
      concurrency: 'unbounded',
    })
    let info: FileSystem.File.Info | undefined
    for (const result of lstats) {
      if (Result.isFailure(result)) return yield* Effect.fail(result.failure)
      info = result.success
      if (info.type === 'SymbolicLink') {
        const [realPath, candidate] = yield* Effect.all(
          [realPathAsStored(candidatePath), fs.lstat(candidatePath)],
          { concurrency: 'unbounded' },
        )
        return { candidatePath, realPath, candidate, real: yield* fs.stat(realPath) }
      }
    }
    const own = info ?? (yield* fs.lstat(projectRoot))
    return { candidatePath, realPath: candidatePath, candidate: own, real: own }
  })
}

/** An existing entry below `projectRoot`, a real path, with its real path and metadata. */
export function existingWorkspaceEntryBelow(projectRoot: string, path: string) {
  return Effect.gen(function* () {
    const relativePath = yield* workspaceRelativePath(path)
    if (relativePath === '.') {
      return yield* Effect.fail(new Error('The workspace root cannot be mutated as an entry.'))
    }
    const resolved = yield* realEntryBelow(projectRoot, relativePath)
    if (!isPathInsideDirectory(projectRoot, resolved.candidatePath)) {
      return yield* Effect.fail(new Error('Workspace file path cannot leave the project root.'))
    }
    if (!isPathInsideDirectory(projectRoot, resolved.realPath)) {
      return yield* Effect.fail(
        new Error('Workspace entry symlink resolves outside the project root.'),
      )
    }
    if (resolved.candidate.type === 'SymbolicLink') {
      return yield* Effect.fail(
        new Error('Workspace mutation does not follow symbolic-link entries.'),
      )
    }
    const entry: ResolvedWorkspaceEntry = {
      projectRoot,
      relativePath,
      realPath: resolved.realPath,
      stats: workspaceEntryStats(resolved.real),
    }
    return entry
  })
}

export function existingWorkspaceEntry(input: {
  readonly projectPath: string
  readonly path: string
}) {
  return Effect.flatMap(workspaceProjectRoot(input.projectPath), (projectRoot) =>
    existingWorkspaceEntryBelow(projectRoot, input.path),
  )
}

export function resolveExistingWorkspaceEntry(input: {
  readonly projectPath: string
  readonly path: string
}) {
  return runPlatformEffect(existingWorkspaceEntry(input))
}

/** An existing file: an entry whose real path is a regular file. */
function asWorkspaceFile(resolved: ResolvedWorkspaceEntry) {
  return Effect.gen(function* () {
    if (resolved.stats.type !== 'File') {
      return yield* Effect.fail(new Error('Workspace path must resolve to a file.'))
    }
    const file: ResolvedWorkspaceFile = { ...resolved, realFilePath: resolved.realPath }
    return file
  })
}

export function existingWorkspaceFile(input: {
  readonly projectPath: string
  readonly path: string
}) {
  return Effect.flatMap(existingWorkspaceEntry(input), asWorkspaceFile)
}

/** An existing file below `projectRoot`, a real path. */
export function existingWorkspaceFileBelow(projectRoot: string, path: string) {
  return Effect.flatMap(existingWorkspaceEntryBelow(projectRoot, path), asWorkspaceFile)
}

export function resolveExistingWorkspaceFile(input: {
  readonly projectPath: string
  readonly path: string
}) {
  return runPlatformEffect(existingWorkspaceFile(input))
}

export function resolveNewWorkspaceEntry(input: {
  readonly projectPath: string
  readonly path: string
}) {
  return runPlatformEffect(
    Effect.gen(function* () {
      const path = yield* Path.Path
      const projectRoot = yield* workspaceProjectRoot(input.projectPath)
      const relativePath = yield* workspaceRelativePath(input.path)
      if (relativePath === '.') {
        return yield* Effect.fail(new Error('Choose a path below the workspace root.'))
      }
      const targetPath = path.resolve(projectRoot, relativePath)
      if (!isPathInsideDirectory(projectRoot, targetPath)) {
        return yield* Effect.fail(new Error('Workspace entry path cannot leave the project root.'))
      }
      const parent = yield* realEntryBelow(
        projectRoot,
        platformPathFor('posix').dirname(relativePath),
      )
      const realParentPath = parent.realPath
      if (!isPathInsideDirectory(projectRoot, realParentPath)) {
        return yield* Effect.fail(
          new Error('Workspace entry parent resolves outside the project root.'),
        )
      }
      const entry: ResolvedNewWorkspaceEntry = {
        projectRoot,
        relativePath,
        targetPath: path.join(realParentPath, path.basename(targetPath)),
      }
      return entry
    }),
  )
}
