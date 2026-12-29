import type { RepositoryPath } from '@shared/types/brand'
import type { GitBranchListResult } from '@shared/types/git'
import { resolveDefaultWorktreeBaseRef } from '@/features/git/lib/worktree-send-plan'
import { useGitStore } from '@/features/git/state/git-store'

export type ProjectBranchStatus = 'project-required' | 'loading' | 'ready' | 'empty' | 'error'

interface ProjectBranchState {
  readonly names: readonly string[]
  readonly currentBranch: string | null
  readonly defaultBranch: string | null
  readonly status: ProjectBranchStatus
}

function resolveProjectBranchState(input: {
  readonly projectPath: string | null
  readonly branches: GitBranchListResult | null
  readonly repositoryPath: RepositoryPath | null
  /** The project's last read list, shown while the slot holds another repository's. */
  readonly cachedBranches: GitBranchListResult | undefined
  readonly isLoading: boolean
  readonly error: string | null
}) {
  if (!input.projectPath) {
    const state: ProjectBranchState = {
      names: [],
      currentBranch: null,
      defaultBranch: null,
      status: 'project-required',
    }
    return state
  }
  if (input.repositoryPath !== input.projectPath) {
    if (input.cachedBranches) return readyBranchState(input.cachedBranches)
    const state: ProjectBranchState = {
      names: [],
      currentBranch: null,
      defaultBranch: null,
      status: 'loading',
    }
    return state
  }
  if (input.error) {
    const state: ProjectBranchState = {
      names: [],
      currentBranch: null,
      defaultBranch: null,
      status: 'error',
    }
    return state
  }
  if (!input.branches && input.isLoading) {
    const state: ProjectBranchState = {
      names: [],
      currentBranch: null,
      defaultBranch: null,
      status: 'loading',
    }
    return state
  }

  return readyBranchState(input.branches)
}

function readyBranchState(branches: GitBranchListResult | null) {
  const names = branches?.branches.flatMap((branch) => (branch.isRemote ? [] : [branch.name])) ?? []
  const currentBranch = branches?.currentBranch ?? null
  const defaultBranch = resolveDefaultWorktreeBaseRef(branches)
  const state: ProjectBranchState = {
    names,
    currentBranch,
    defaultBranch,
    status: currentBranch || (branches?.branches.length ?? 0) > 0 ? 'ready' : 'empty',
  }
  return state
}

/** Project-keyed view of the global repository branch snapshot. */
export function useProjectBranchState(projectPath: string | null) {
  const branches = useGitStore((state) => state.branches)
  const repositoryPath = useGitStore((state) => state.branchesRepositoryPath)
  const cachedBranches = useGitStore((state) =>
    projectPath ? state.branchListsByRepositoryPath[projectPath] : undefined,
  )
  const isLoading = useGitStore((state) => state.isLoadingBranches)
  const error = useGitStore((state) => state.branchesError)
  return resolveProjectBranchState({
    projectPath,
    branches,
    repositoryPath,
    cachedBranches,
    isLoading,
    error,
  })
}
