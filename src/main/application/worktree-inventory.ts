import type { GitWorktreeInfo } from '@shared/types/git'
import type { Settings } from '@shared/types/settings'
import type {
  WorktreeCleanupFailure,
  WorktreeInventory,
  WorktreeInventoryEntry,
} from '@shared/types/worktree-inventory'
import { decideAutomaticWorktreeRemoval } from '@shared/utils/automatic-worktree-removal'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import {
  classifyWorktree,
  type WorktreeFacts,
  worktreeArchivedAt,
} from '../domain/worktree-inventory/worktree-classification'
import { GitWorktreeService } from '../ports/git-worktree-service'
import { SessionWorkspaceResourceRepository } from '../ports/session-workspace-resource-repository'
import { WorktreeSpaceService } from '../ports/worktree-space-service'
import { managedWorktreeRoots } from '../services/git/session-worktree-path'
import { SettingsService } from '../services/settings-service'
import { yieldToHostForeground } from './host-background-turn'
import { listRetainedPreparation } from './retained-workspace-preparation'
import { readGitState, readSubmoduleRefusal, submoduleCheckPermits } from './worktree-inventory-git'
import {
  createCanonicalizer,
  gatherWorktreeUsageFacts,
  isWithin,
  usageOfWorktree,
} from './worktree-usage'
import { platformPath } from '../platform/platform-services'

/** Bounded parallel `git worktree list` reads, one per known project. */
const PROJECT_READ_CONCURRENCY = 4
/** Bounded parallel `git status` and `rev-list` reads, two per worktree. */
const WORKTREE_CHECK_CONCURRENCY = 6
const BACKGROUND_WORKTREE_CHECK_CONCURRENCY = 2
const BACKGROUND_SUBMODULE_CHECK_CONCURRENCY = 1

interface ListedRepository {
  /** The known, authorized project path that listed it; Settings acts through it. */
  readonly projectPath: string
  /** That path is in the main checkout rather than in one of the linked worktrees. */
  readonly listedFromMain: boolean
  readonly canonicalMain: string
  readonly opened: boolean
  readonly worktrees: readonly GitWorktreeInfo[]
}

function knownProjectPaths(settings: Settings, managedProjects: readonly string[]) {
  const path = platformPath()
  const raw = [
    ...(settings.projectPath ? [settings.projectPath] : []),
    ...settings.recentProjects,
    ...Object.keys(settings.projectDisplayNames),
    ...managedProjects,
  ]
  return [...new Set(raw.map((candidate) => path.resolve(candidate)))]
}

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error))

/**
 * One listing per repository keyed by canonical main checkout; retains an authorized project path
 * (preferring one in the main checkout over a linked worktree) because Settings acts through it.
 */
function listRepositories(
  projectPaths: readonly string[],
  openedProject: string | null,
  canonical: (candidate: string) => Promise<string>,
  problems: string[],
) {
  return Effect.gen(function* () {
    const gitWorktrees = yield* GitWorktreeService
    const listings = yield* Effect.forEach(
      projectPaths,
      (projectPath) =>
        gitWorktrees.list(projectPath).pipe(
          Effect.map((listed) => ({ projectPath, worktrees: listed.worktrees })),
          Effect.catchDefect((defect) => {
            problems.push(`Could not list worktrees for ${projectPath}: ${errorMessage(defect)}`)
            return Effect.succeed({ projectPath, worktrees: [] })
          }),
        ),
      { concurrency: PROJECT_READ_CONCURRENCY },
    )
    const openedCanonical = openedProject
      ? yield* Effect.promise(() => canonical(openedProject))
      : null
    const repositories = new Map<string, ListedRepository>()
    for (const listing of listings) {
      const main = listing.worktrees.find((worktree) => worktree.isMain)
      if (!main) continue
      const canonicalMain = yield* Effect.promise(() => canonical(main.path))
      const canonicalPaths = yield* Effect.promise(() =>
        Promise.all(listing.worktrees.map((worktree) => canonical(worktree.path))),
      )
      const opened =
        openedCanonical !== null &&
        canonicalPaths.some((worktreePath) => isWithin(openedCanonical, worktreePath))
      const listedFrom = yield* Effect.promise(() => canonical(listing.projectPath))
      const listedFromMain = !listing.worktrees.some(
        (wt, i) => !wt.isMain && isWithin(listedFrom, canonicalPaths[i] ?? wt.path),
      )
      const known = repositories.get(canonicalMain)
      if (known) {
        repositories.set(canonicalMain, {
          ...known,
          projectPath:
            listedFromMain && !known.listedFromMain ? listing.projectPath : known.projectPath,
          listedFromMain: known.listedFromMain || listedFromMain,
          opened: known.opened || opened,
        })
        continue
      }
      repositories.set(canonicalMain, {
        projectPath: listing.projectPath,
        listedFromMain,
        canonicalMain,
        opened,
        worktrees: listing.worktrees,
      })
    }
    return [...repositories.values()]
  })
}

/**
 * Managed worktrees across projects (recorded by this profile, since the managed folder is shared
 * across profiles) plus every worktree of the opened project (ADR 0060).
 */
function inventoryCandidates(
  repositories: readonly ListedRepository[],
  managedPaths: ReadonlySet<string>,
  canonical: (candidate: string) => Promise<string>,
  configuredWorktreesRoot?: string | null,
) {
  return Effect.promise(async () => {
    const roots = await Promise.all(
      managedWorktreeRoots(undefined, configuredWorktreesRoot).map(canonical),
    )
    const linked = repositories.flatMap((repository) =>
      repository.worktrees.filter((wt) => !wt.isMain).map((worktree) => ({ repository, worktree })),
    )
    const resolved = await Promise.all(
      linked.map(async ({ repository, worktree }) => {
        const canonicalPath = await canonical(worktree.path)
        const managed = managedPaths.has(canonicalPath)
        const underManagedRoot = roots.some((root) => isWithin(canonicalPath, root))
        return { repository, worktree, canonicalPath, managed, underManagedRoot }
      }),
    )
    return resolved.filter((c) => c.managed || c.underManagedRoot || c.repository.opened)
  })
}

function readCleanupFailures(
  projectPaths: readonly string[],
  canonical: (candidate: string) => Promise<string>,
  problems: string[],
) {
  return Effect.gen(function* () {
    const failures = new Map<string, WorktreeCleanupFailure>()
    const results = yield* Effect.forEach(
      projectPaths,
      (projectPath) =>
        listRetainedPreparation(projectPath).pipe(
          Effect.map((retained) => ({ projectPath, workspaces: retained?.workspaces ?? [] })),
          Effect.catch((error) => {
            problems.push(`Could not load cleanup recovery: ${errorMessage(error)}`)
            return Effect.succeed({ projectPath, workspaces: [] })
          }),
        ),
      { concurrency: PROJECT_READ_CONCURRENCY },
    )
    for (const { projectPath, workspaces } of results) {
      for (const { path: workspacePath, ...failure } of workspaces) {
        const key = yield* Effect.promise(() => canonical(workspacePath))
        failures.set(key, { projectPath, ...failure })
      }
    }
    return failures
  })
}

export interface ListWorktreeInventoryOptions {
  readonly onlyPath?: string
  readonly background?: boolean
  readonly isDraining?: () => boolean
}

/**
 * Settings > Worktrees: every worktree OpenWaggle manages, classified (ADR 0060). `onlyPath`
 * reads one worktree afresh, as Automatic worktree removal does just before removing it.
 */
export function listWorktreeInventory(
  now = Date.now(),
  options: ListWorktreeInventoryOptions = {},
) {
  return Effect.gen(function* () {
    const settings = yield* (yield* SettingsService).get()
    const workspaces = yield* SessionWorkspaceResourceRepository
    const space = Option.getOrNull(yield* Effect.serviceOption(WorktreeSpaceService))
    const canonical = createCanonicalizer()
    const problems: string[] = []
    const resources = yield* workspaces.listManagedWorktreeRemovalCandidates()
    const managedPaths = new Set(
      yield* Effect.promise(() => Promise.all(resources.map((r) => canonical(r.workingPath)))),
    )
    const resourceProjects = resources.map((r) => r.projectPath)
    const repositories = yield* listRepositories(
      knownProjectPaths(settings, resourceProjects),
      settings.projectPath,
      canonical,
      problems,
    )
    const listed = yield* inventoryCandidates(
      repositories,
      managedPaths,
      canonical,
      settings.worktreesDirectory,
    )
    const { onlyPath, background = false, isDraining } = options
    const candidates =
      onlyPath === undefined ? listed : listed.filter((c) => c.worktree.path === onlyPath)
    const { facts } = yield* gatherWorktreeUsageFacts(
      [],
      candidates.map((c) => c.worktree.path),
    )
    const cleanupFailures = yield* readCleanupFailures(
      [...new Set(resourceProjects)],
      canonical,
      problems,
    )
    const submodulePermits = yield* submoduleCheckPermits(
      background ? BACKGROUND_SUBMODULE_CHECK_CONCURRENCY : undefined,
    )
    const evaluated = yield* Effect.forEach(
      candidates,
      (candidate) =>
        Effect.gen(function* () {
          if (background) {
            if (isDraining?.()) return null
            yield* yieldToHostForeground
            if (isDraining?.()) return null
          }
          const usage = usageOfWorktree(candidate.canonicalPath, facts)
          const git = yield* readGitState(candidate.worktree.path)
          const submoduleRefusal = yield* readSubmoduleRefusal(
            candidate.worktree.path,
            { ...usage, ...git },
            submodulePermits,
          )
          const cachedSpace = space
            ? yield* space.cached(candidate.worktree.path, Number.POSITIVE_INFINITY)
            : null
          const cleanupFailure = cleanupFailures.get(candidate.canonicalPath)
          const classified = {
            managed: candidate.managed,
            blockers: usage.blockers,
            archivedAt: worktreeArchivedAt(usage.sessions),
            ...classifyWorktree({
              managed: candidate.managed,
              underManagedRoot: candidate.underManagedRoot,
              locked: candidate.worktree.locked === true,
              sessions: usage.sessions,
              blockers: usage.blockers,
              ...git,
              submoduleRefusal,
              cleanupFailed: cleanupFailure !== undefined,
            } satisfies WorktreeFacts),
          }
          return {
            path: candidate.worktree.path,
            projectPath: candidate.repository.projectPath,
            branch: candidate.worktree.branch,
            sessions: usage.sessions,
            ...git,
            ...(cleanupFailure ? { cleanupFailure } : {}),
            ...classified,
            automaticRemoval: decideAutomaticWorktreeRemoval(
              classified,
              settings.automaticWorktreeRemoval,
              now,
            ),
            ...(cachedSpace === null
              ? {}
              : { reclaimableSpace: { path: candidate.worktree.path, ...cachedSpace } }),
          } satisfies WorktreeInventoryEntry
        }),
      {
        concurrency: background
          ? BACKGROUND_WORKTREE_CHECK_CONCURRENCY
          : WORKTREE_CHECK_CONCURRENCY,
      },
    )
    const entries = evaluated.filter((entry) => entry !== null)
    const projects = repositories
      .filter((r) => r.opened || entries.some((e) => e.projectPath === r.projectPath))
      .map((r) => ({
        projectPath: r.projectPath,
        name:
          settings.projectDisplayNames[r.projectPath] ??
          (platformPath().basename(r.projectPath) || r.projectPath),
        opened: r.opened,
      }))
    return { projects, entries, problems } satisfies WorktreeInventory
  })
}
