import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import type {
  UsageCostManagedWorktree,
  UsageCostScanSession,
} from '../../domain/usage-cost/usage-cost-aggregate'
import { platformPath, runPlatformEffect } from '../../platform/platform-services'
import { managedWorktreeRoot } from '../../services/git/session-worktree-path'
import { realPathAsStored } from '../filesystem/real-path-as-stored'
import { homeDirectory } from '../platform/platform-info'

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

/** The `.git` file of a folder, or `null` when it has none or it cannot be read. */
export function readGitPointer(directory: string) {
  return runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      return yield* fs.readFileString(path.join(directory, '.git'), 'utf8')
    }).pipe(Effect.orElseSucceed(() => null)),
  )
}

/**
 * Usage & Cost: which project a session counts toward (CONTEXT.md: Owning project), in order: a temporary root,
 * the primary repository a worktree's `.git` pointer names, the Workspace record of a managed
 * worktree whose folder is gone, the known project that contains the folder, and last the one
 * project a removed worktree's folder layout names.
 */

/**
 * Structural project resolution. A managed worktree is a real git worktree, so
 * its `.git` pointer names the primary repository — the project identity is
 * resolved from git itself, never from the UUID worktree folder name.
 */
export function resolvePrimaryRepositoryFromGitDir(gitDir: string) {
  const normalized = gitDir.replace(/\\/g, '/')
  const hadWorktreeSuffix = /\/worktrees\/[^/]+$/.test(normalized)
  const withoutWorktree = normalized.replace(/\/worktrees\/[^/]+$/, '')
  if (!hadWorktreeSuffix) {
    if (!withoutWorktree.endsWith('/.git')) return null
    return withoutWorktree.slice(0, -'/.git'.length)
  }
  const primary = withoutWorktree.endsWith('/.git')
    ? withoutWorktree.slice(0, -'/.git'.length)
    : withoutWorktree
  return primary === '' ? null : primary
}

/** Distinct cwds read side by side when resolving their projects. */
const PROJECT_RESOLUTION_CONCURRENCY = 16

/**
 * Resolves each cwd to its project once per Host run: a temporary root (longest wins, so a scratch
 * folder inside `/tmp` still resolves to its exact root) or a worktree's primary repository.
 */
export function createProjectResolver(temporaryRoots: readonly string[]) {
  const identityByCwd = new Map<string, string | null>()
  let knownProjectLocations: readonly ProjectLocation[] = []
  let knownProjectsSource = ''

  async function resolve(cwd: string) {
    const identity =
      temporaryRoots.find((root) => isPathInsideProject(cwd, root)) ??
      (await resolveWorktreePrimaryRepository(cwd))
    identityByCwd.set(cwd, identity)
  }

  async function resolveAll(cwds: readonly (string | null)[]) {
    const pending = [
      ...new Set(cwds.filter((cwd): cwd is string => cwd !== null && !identityByCwd.has(cwd))),
    ]
    for (let start = 0; start < pending.length; start += PROJECT_RESOLUTION_CONCURRENCY) {
      await Promise.all(pending.slice(start, start + PROJECT_RESOLUTION_CONCURRENCY).map(resolve))
    }
    return identityByCwd
  }

  async function syncKnownProjects(knownProjects: readonly string[] | undefined) {
    const source = (knownProjects ?? []).join('\u0000')
    if (source === knownProjectsSource) return knownProjectLocations
    knownProjectsSource = source
    knownProjectLocations = await projectLocations(knownProjects ?? [])
    return knownProjectLocations
  }

  return { resolveAll, syncKnownProjects }
}

async function resolveWorktreePrimaryRepository(cwd: string) {
  const pointer = await readGitPointer(cwd)
  if (pointer === null || !pointer.startsWith('gitdir:')) return null
  return resolvePrimaryRepositoryFromGitDir(pointer.slice('gitdir:'.length).trim())
}

/**
 * Folders where a tool makes git worktrees under a name that includes the repository's folder
 * name, and which part of the path below the root that is. OpenWaggle's is
 * `resolveWorkspaceWorktreePath` (`<repo>/<workspace id>`); herdr's is `<repo>/<branch>`, and
 * Codex's `<id>/<repo>`.
 */
export interface WorktreeLayout {
  readonly root: string
  readonly repositorySegment: number
}

/** How many folders below a layout's root its worktrees are. */
const WORKTREE_DEPTH = 2

export function knownWorktreeLayouts(home = homeDirectory()) {
  const join = platformPath().join
  const layouts: readonly WorktreeLayout[] = [
    // `<repo>/<workspace id>`, as resolveWorkspaceWorktreePath lays it out.
    { root: managedWorktreeRoot(home), repositorySegment: 0 },
    { root: join(home, '.herdr', 'worktrees'), repositorySegment: 0 },
    { root: join(home, '.codex', 'worktrees'), repositorySegment: 1 },
  ]
  return layouts
}

/** The repository folder name a worktree layout puts in `cwd`, or `null` outside every layout. */
function layoutRepositoryName(cwd: string, layouts: readonly WorktreeLayout[]) {
  for (const layout of layouts) {
    if (!isPathInsideProject(cwd, layout.root)) continue
    const below = platformPath()
      .relative(layout.root, cwd)
      .split(/[\\/]+/u)
      .filter(Boolean)
    // Every layout puts a worktree two folders below its root; the root's own folders are not one.
    if (below.length < WORKTREE_DEPTH) continue
    return below[layout.repositorySegment] ?? null
  }
  return null
}

/**
 * Projects by their folder name, from every project the scan knows: OpenWaggle's, those of its
 * Workspace records, and those git resolved for other sessions. A name two projects share
 * names neither.
 */
export function projectsByFolderName(paths: Iterable<string | null>) {
  const byName = new Map<string, string | null>()
  for (const path of paths) {
    if (path === null) continue
    const name = platformPath().basename(path)
    const known = byName.get(name)
    // A second project with the name makes it ambiguous for good.
    byName.set(name, known === undefined || known === path ? path : null)
  }
  return byName
}

export interface OwningProjectContext {
  readonly managedWorktrees: readonly UsageCostManagedWorktree[]
  readonly knownProjectLocations: readonly ProjectLocation[]
  readonly layouts: readonly WorktreeLayout[]
  readonly projectsByName: ReadonlyMap<string, string | null>
}

/**
 * A cwd git could not resolve belongs to the managed worktree it sits in, whose folder may be gone,
 * then to the known project that contains it, and last, for a removed worktree in a known layout,
 * to the only project with the repository folder name the layout records.
 */
export function attributeOwningProject(
  session: UsageCostScanSession,
  context: OwningProjectContext,
) {
  if (session.resolvedProjectPath !== null || session.cwd === null) return session
  const owner =
    managedWorktreeProject(session.cwd, context.managedWorktrees) ??
    owningProject(session.cwd, context.knownProjectLocations) ??
    layoutProject(session.cwd, context)
  if (owner === null) return session
  return { ...session, resolvedProjectPath: owner }
}

function layoutProject(cwd: string, context: OwningProjectContext) {
  const name = layoutRepositoryName(cwd, context.layouts)
  return name === null ? null : (context.projectsByName.get(name) ?? null)
}

/** The project of the most specific managed worktree `cwd` is in. */
function managedWorktreeProject(
  cwd: string,
  managedWorktrees: readonly UsageCostManagedWorktree[],
) {
  let owner: UsageCostManagedWorktree | null = null
  for (const worktree of managedWorktrees) {
    if (!isPathInsideProject(cwd, worktree.workingPath)) continue
    if (owner === null || worktree.workingPath.length > owner.workingPath.length) owner = worktree
  }
  return owner?.projectPath ?? null
}
