import type { RepositoryPath } from '@shared/types/brand'
import type { GitBranchListResult } from '@shared/types/git'
import { api } from '@/shared/lib/ipc'
import { createRendererLogger } from '@/shared/lib/logger'

const logger = createRendererLogger('git-store')

interface BranchListCache {
  readonly branchListsByRepositoryPath: Readonly<Record<string, GitBranchListResult>>
}

/** Branch lists read ahead and still in flight, so a repository is read once at a time. */
const branchListPrefetches = new Set<string>()

/**
 * Reads a repository's branch list into the per-repository cache, unless it is cached or being
 * read. Nothing shown reads that cache until a Session in that repository opens.
 */
export function prefetchBranchList(
  repositoryPath: RepositoryPath,
  get: () => BranchListCache,
  set: (partial: (state: BranchListCache) => Partial<BranchListCache>) => void,
) {
  if (
    get().branchListsByRepositoryPath[repositoryPath] ||
    branchListPrefetches.has(repositoryPath)
  ) {
    return
  }
  branchListPrefetches.add(repositoryPath)
  // Sent from a microtask, so a failure to send lands in the handler below, not in the caller.
  void Promise.resolve()
    .then(() => api.listGitBranches(repositoryPath))
    .then(
      (branches) => {
        // A list read since by the slot is newer; keep it.
        if (get().branchListsByRepositoryPath[repositoryPath]) return
        set((state) => ({
          branchListsByRepositoryPath: {
            ...state.branchListsByRepositoryPath,
            [repositoryPath]: branches,
          },
        }))
      },
      (error: unknown) => {
        logger.warn('Failed to prefetch Git branches', {
          message: error instanceof Error ? error.message : String(error),
        })
      },
    )
    .finally(() => {
      branchListPrefetches.delete(repositoryPath)
    })
}
