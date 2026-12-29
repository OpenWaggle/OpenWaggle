import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import {
  type ChangeRequestProjectRepository,
  isOriginProjectRepository,
  matchProjectRepository,
  sameRepository,
} from './change-request-page-backend'

/*
 * The repositories of the person's projects, for the Pull requests page (issue #702). Each
 * project's remotes are read from its Git config and kept for a while. A read while one runs joins
 * it, a stale answer is served while it is read again (and kept for another while when that read
 * fails, which is told once), and a project that is no longer one is forgotten. A detail asks for
 * one repository, prefers a project whose `origin` matches (stopping once one does), and falls
 * back to the first project in the Sidebar's order that has any matching remote.
 */

interface CatalogueDependencies {
  /** The person's project paths, in the Sidebar's order. */
  readonly paths: () => Promise<readonly string[]>
  /** The repositories a project's remotes name (`origin` first). Should not reject. */
  readonly resolve: (projectPath: string) => Promise<readonly ChangeRequestProjectRepository[]>
  /** Told once when reading a stale project again failed; its stale answer stays. */
  readonly staleReadFailed: (projectPath: string, cause: unknown) => void
  readonly now: () => number
  readonly ttlMs: number
  /** Projects resolved at once. */
  readonly concurrency: number
}

interface Resolved {
  readonly at: number
  readonly value: readonly ChangeRequestProjectRepository[]
}

export function createProjectCatalogue(dependencies: CatalogueDependencies) {
  const resolved = new Map<string, Resolved>()
  const running = new Map<string, Promise<readonly ChangeRequestProjectRepository[]>>()

  function readAgain(projectPath: string) {
    const known = running.get(projectPath)
    if (known !== undefined) return known
    const read = dependencies.resolve(projectPath).then((value) => {
      resolved.set(projectPath, { at: dependencies.now(), value })
      return value
    })
    const settled = read.finally(() => running.delete(projectPath))
    running.set(projectPath, settled)
    return settled
  }

  /**
   * Reads a stale project again unless a read runs. A failed read keeps the stale answer with the
   * time it failed, so the next try waits the usual interval, and is told once, not per reader.
   */
  function refresh(projectPath: string, cached: Resolved) {
    if (running.has(projectPath)) return
    readAgain(projectPath).catch((cause: unknown) => {
      if (resolved.get(projectPath) === cached) {
        resolved.set(projectPath, { at: dependencies.now(), value: cached.value })
      }
      dependencies.staleReadFailed(projectPath, cause)
    })
  }

  /** The project's repositories; a stale one is answered at once and read again behind it. */
  function repositoriesOf(projectPath: string) {
    const cached = resolved.get(projectPath)
    if (cached === undefined) return readAgain(projectPath)
    if (dependencies.now() - cached.at >= dependencies.ttlMs) refresh(projectPath, cached)
    return Promise.resolve(cached.value)
  }

  /** The project paths now, with every path that is no longer a project forgotten. */
  async function currentPaths() {
    const paths = await dependencies.paths()
    const current = new Set(paths)
    for (const known of resolved.keys()) {
      if (!current.has(known)) resolved.delete(known)
    }
    return paths
  }

  /** Resolves `paths` a few at a time, stopping once `stop` says no later project can win. */
  async function walk(
    paths: readonly string[],
    stop: (entry: ChangeRequestProjectRepository) => boolean,
  ) {
    const answer: ChangeRequestProjectRepository[] = []
    for (let start = 0; start < paths.length; start += dependencies.concurrency) {
      const batch = paths.slice(start, start + dependencies.concurrency)
      for (const entries of await Promise.all(batch.map(repositoriesOf))) {
        for (const entry of entries) {
          answer.push(entry)
          if (stop(entry)) return answer
        }
      }
    }
    return answer
  }

  return {
    /** Drops a cached project's entry so the next read resolves its remotes again. */
    forget: (projectPath: string) => {
      resolved.delete(projectPath)
    },
    /** Every resolved remote of every project, in the Sidebar's order (`origin` first per project). */
    projects: async () => walk(await currentPaths(), () => false),
    /**
     * The project holding `repository`, or null: prefers a project whose `origin` matches, then
     * the first project in the Sidebar's order with any matching remote.
     */
    projectOf: async (repository: SourceControlRepositoryIdentity) => {
      const paths = await currentPaths()
      // Only an `origin` match cannot be beaten by a later project, so a cold walk stops there.
      const entries = await walk(
        paths,
        (entry) => isOriginProjectRepository(entry) && sameRepository(entry.repository, repository),
      )
      return matchProjectRepository(entries, repository)?.projectPath ?? null
    },
  }
}
