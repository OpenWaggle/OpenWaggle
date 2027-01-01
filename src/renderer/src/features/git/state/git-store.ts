import type { RepositoryPath, WorkingPath } from '@shared/types/brand'
import type {
  GitBranchCheckoutPayload,
  GitBranchCreatePayload,
  GitBranchListResult,
  GitBranchMutationResult,
  GitCommitPayload,
  GitCommitResult,
  GitStatusSummary,
} from '@shared/types/git'
import { create } from 'zustand'
import { api } from '@/shared/lib/ipc'
import { prefetchBranchList } from './git-branch-prefetch'
import {
  getErrorMessage,
  resolveGitBranchMutationResult,
  resolveGitCommitResult,
} from './git-store-results'

/** Status for one working tree. Keyed by Working path so sessions do not overwrite each other. */
export interface GitWorkingTreeStatus {
  readonly status: GitStatusSummary | null
  readonly isLoading: boolean
  readonly error: string | null
}

const EMPTY_WORKING_TREE_STATUS: GitWorkingTreeStatus = {
  status: null,
  isLoading: false,
  error: null,
}

interface GitState {
  /**
   * Status per Working path (ADR 0018). A single slot could not represent two
   * sessions running in two worktrees, which is exactly the case this fixes.
   */
  statusByWorkingPath: Readonly<Record<string, GitWorkingTreeStatus>>
  /**
   * Branch list is repository-level, not per session: a linked worktree shares
   * `refs/` with the primary checkout, so one slot is correct and a map would
   * duplicate identical data per session.
   */
  branches: GitBranchListResult | null
  branchesRepositoryPath: RepositoryPath | null
  /**
   * The last branch list read for each repository. A Session in another project shows its list
   * at once while the slot above follows it, instead of "Loading branches…".
   */
  branchListsByRepositoryPath: Readonly<Record<string, GitBranchListResult>>
  isLoadingBranches: boolean
  branchesError: string | null
  isCommitting: boolean
  isBranchActionRunning: boolean
  refreshStatus: (workingPath: WorkingPath | null) => Promise<void>
  refreshBranches: (repositoryPath: RepositoryPath | null) => Promise<void>
  /** Reads a repository's branch list into the cache, ahead of opening a Session in it. */
  prefetchBranches: (repositoryPath: RepositoryPath) => void
  commit: (workingPath: WorkingPath, payload: GitCommitPayload) => Promise<GitCommitResult>
  checkoutBranch: (
    workingPath: WorkingPath,
    repositoryPath: RepositoryPath,
    payload: GitBranchCheckoutPayload,
  ) => Promise<GitBranchMutationResult>
  createBranch: (
    workingPath: WorkingPath,
    repositoryPath: RepositoryPath,
    payload: GitBranchCreatePayload,
  ) => Promise<GitBranchMutationResult>
}

/** Per-path request ids, so a slow response for one tree cannot overwrite a newer one. */
const latestStatusRequestIdByPath = new Map<string, number>()
let latestBranchesRequestId = 0
/** The newest branch-list request per repository, which alone may write that repository's cache. */
const latestBranchListRequestByRepository = new Map<string, number>()

function nextStatusRequestId(workingPath: string) {
  const next = (latestStatusRequestIdByPath.get(workingPath) ?? 0) + 1
  latestStatusRequestIdByPath.set(workingPath, next)
  return next
}

function isStaleStatusRequest(workingPath: string, requestId: number) {
  return latestStatusRequestIdByPath.get(workingPath) !== requestId
}

function nextBranchesRequestId(repositoryPath: string | null) {
  latestBranchesRequestId += 1
  if (repositoryPath !== null) {
    latestBranchListRequestByRepository.set(repositoryPath, latestBranchesRequestId)
  }
  return latestBranchesRequestId
}

function isStaleBranchesRequest(requestId: number) {
  return latestBranchesRequestId !== requestId
}

/** Read one working tree's status slice, defaulting to empty rather than undefined. */
export function selectWorkingTreeStatus(
  state: Pick<GitState, 'statusByWorkingPath'>,
  workingPath: string | null,
) {
  if (workingPath === null) return EMPTY_WORKING_TREE_STATUS
  return state.statusByWorkingPath[workingPath] ?? EMPTY_WORKING_TREE_STATUS
}

export const useGitStore = create<GitState>((set, get) => ({
  statusByWorkingPath: {},
  branches: null,
  branchesRepositoryPath: null,
  branchListsByRepositoryPath: {},
  isLoadingBranches: false,
  branchesError: null,
  isCommitting: false,
  isBranchActionRunning: false,

  async refreshStatus(workingPath: WorkingPath | null) {
    if (workingPath === null) return
    const requestId = nextStatusRequestId(workingPath)
    patchWorkingTree(set, workingPath, { isLoading: true, error: null })

    try {
      const status = await api.getGitStatus(workingPath)
      if (isStaleStatusRequest(workingPath, requestId)) return
      patchWorkingTree(
        set,
        workingPath,
        'unavailable' in status
          ? { status: null, isLoading: false, error: status.message }
          : { status, isLoading: false, error: null },
      )
    } catch (err) {
      if (isStaleStatusRequest(workingPath, requestId)) return
      patchWorkingTree(set, workingPath, {
        status: null,
        isLoading: false,
        error: getErrorMessage(err, 'Failed to load Git status.'),
      })
    }
  },

  async refreshBranches(repositoryPath: RepositoryPath | null) {
    const requestId = nextBranchesRequestId(repositoryPath)
    if (repositoryPath === null) {
      set({
        branches: null,
        branchesRepositoryPath: null,
        isLoadingBranches: false,
        branchesError: null,
      })
      return
    }

    set((state) => ({
      branches:
        state.branchesRepositoryPath === repositoryPath
          ? state.branches
          : (state.branchListsByRepositoryPath[repositoryPath] ?? null),
      branchesRepositoryPath: repositoryPath,
      isLoadingBranches: true,
      branchesError: null,
    }))
    try {
      const branches = await api.listGitBranches(repositoryPath)
      if (isStaleBranchesRequest(requestId)) {
        // The slot follows another repository now, but this repository's cache is shown when it is
        // opened: its newest read still belongs there (a clone's list read once it finished).
        if (latestBranchListRequestByRepository.get(repositoryPath) === requestId) {
          set((state) => ({
            branchListsByRepositoryPath: {
              ...state.branchListsByRepositoryPath,
              [repositoryPath]: branches,
            },
          }))
        }
        return
      }
      set((state) => ({
        branches,
        isLoadingBranches: false,
        branchesError: null,
        branchListsByRepositoryPath: {
          ...state.branchListsByRepositoryPath,
          [repositoryPath]: branches,
        },
      }))
    } catch (err) {
      if (isStaleBranchesRequest(requestId)) return
      set({
        isLoadingBranches: false,
        branchesError: getErrorMessage(err, 'Failed to load Git branches.'),
      })
    }
  },

  prefetchBranches(repositoryPath: RepositoryPath) {
    prefetchBranchList(repositoryPath, get, set)
  },

  async commit(workingPath: WorkingPath, payload: GitCommitPayload) {
    set({ isCommitting: true })
    try {
      return await resolveGitCommitResult(api.commitGit(workingPath, payload), () =>
        get().refreshStatus(workingPath),
      )
    } finally {
      set({ isCommitting: false })
    }
  },

  async checkoutBranch(
    workingPath: WorkingPath,
    repositoryPath: RepositoryPath,
    payload: GitBranchCheckoutPayload,
  ) {
    return runBranchMutation(set, () =>
      resolveGitBranchMutationResult(api.checkoutGitBranch(workingPath, payload), () =>
        refreshAfterBranchMutation(get, workingPath, repositoryPath),
      ),
    )
  },

  async createBranch(
    workingPath: WorkingPath,
    repositoryPath: RepositoryPath,
    payload: GitBranchCreatePayload,
  ) {
    return runBranchMutation(set, () =>
      resolveGitBranchMutationResult(api.createGitBranch(workingPath, payload), () =>
        refreshAfterBranchMutation(get, workingPath, repositoryPath),
      ),
    )
  },
}))

type SetGitState = (partial: (state: GitState) => Partial<GitState>) => void

function patchWorkingTree(
  set: SetGitState,
  workingPath: string,
  patch: Partial<GitWorkingTreeStatus>,
) {
  set((state) => ({
    statusByWorkingPath: {
      ...state.statusByWorkingPath,
      [workingPath]: {
        ...(state.statusByWorkingPath[workingPath] ?? EMPTY_WORKING_TREE_STATUS),
        ...patch,
      },
    },
  }))
}

/**
 * A checkout or branch creation changes both the working tree's HEAD and the
 * repository's refs, so both slices are refreshed. Branches are listed from the
 * working path deliberately: a linked worktree shares `refs/` with the primary
 * checkout, so the list is identical and the working path is the one guaranteed to
 * exist for this session.
 */
async function refreshAfterBranchMutation(
  get: () => GitState,
  workingPath: WorkingPath,
  repositoryPath: RepositoryPath,
) {
  const refreshBranches =
    get().branchesRepositoryPath === repositoryPath
      ? get().refreshBranches(repositoryPath)
      : Promise.resolve()
  await Promise.all([get().refreshStatus(workingPath), refreshBranches])
}

async function runBranchMutation(
  set: (partial: Partial<GitState>) => void,
  run: () => Promise<GitBranchMutationResult>,
) {
  set({ isBranchActionRunning: true })
  try {
    return await run()
  } finally {
    set({ isBranchActionRunning: false })
  }
}
