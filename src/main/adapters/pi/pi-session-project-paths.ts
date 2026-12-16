import * as Effect from 'effect/Effect'
import { platformPath, runPlatformEffect } from '../../platform/platform-services'
import { realPathAsStored } from '../filesystem/real-path-as-stored'

/**
 * Which project a Pi session belongs to, from the folder its header records (ADR 0051).
 */

/** Pi's directory-name encoding of a working directory, without the closing `--`. */
export function encodedPathPrefix(directory: string) {
  return `--${platformPath()
    .resolve(directory)
    .replace(/^[/\\]/, '')
    .replace(/[/\\:]/g, '-')}`
}

export function sessionDirectoryMayBelongTo(directoryName: string, projectPrefix: string) {
  return directoryName === `${projectPrefix}--` || directoryName.startsWith(`${projectPrefix}-`)
}

export function isPathInsideProject(candidate: string, projectPath: string) {
  const path = platformPath()
  const relative = path.relative(path.resolve(projectPath), path.resolve(candidate))
  if (path.isAbsolute(relative)) return false
  return relative !== '..' && !relative.startsWith(`..${path.sep}`)
}

/** A project as OpenWaggle lists it, and the physical folder it resolves to. */
export interface ProjectLocation {
  readonly projectPath: string
  readonly physicalPath: string
}

/**
 * Pi records the physical folder it ran in (`process.cwd()`), so a project opened through a
 * symbolic link, or under `/tmp` on macOS, is matched by both its path and the folder it resolves
 * to. A path that cannot be resolved is matched as written.
 */
export function projectLocations(projectPaths: readonly string[]) {
  return runPlatformEffect(
    Effect.forEach(
      projectPaths,
      (projectPath) =>
        physicalPathOf(projectPath).pipe(
          Effect.map((physical) => ({ projectPath, physicalPath: physical })),
        ),
      { concurrency: 'unbounded' },
    ),
  )
}

/** The most specific project the header's cwd is in, by the path OpenWaggle lists it under. */
export function owningProject(cwd: string, projects: readonly ProjectLocation[]) {
  let owner: { readonly projectPath: string; readonly depth: number } | null = null
  for (const project of projects) {
    const match = [project.projectPath, project.physicalPath].find((candidate) =>
      isPathInsideProject(cwd, candidate),
    )
    if (match === undefined) continue
    if (owner === null || match.length > owner.depth) {
      owner = { projectPath: project.projectPath, depth: match.length }
    }
  }
  return owner?.projectPath ?? null
}

/**
 * The physical folder a path resolves to, as Pi's `process.cwd()` reports it when `pi` runs there:
 * in the letter case the file system stores, which `getcwd` gives and Effect's `realPath` does not
 * on a case-insensitive volume. The path as written when it cannot be resolved.
 */
export function physicalPathOf(directory: string) {
  return realPathAsStored(directory).pipe(Effect.orElseSucceed(() => directory))
}

/** {@link physicalPathOf} for Promise code. */
export function physicalPath(directory: string) {
  return runPlatformEffect(physicalPathOf(directory))
}

/** Whether `candidate` is inside the project, by its path or the folder it resolves to. */
export function isInsideProjectLocation(candidate: string, projectPath: string) {
  if (isPathInsideProject(candidate, projectPath)) return Effect.succeed(true)
  return physicalPathOf(projectPath).pipe(
    Effect.map((physical) => isPathInsideProject(candidate, physical)),
  )
}
