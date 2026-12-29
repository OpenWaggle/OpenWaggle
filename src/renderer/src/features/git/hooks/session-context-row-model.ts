import type { SessionId } from '@shared/types/brand'
import type { WorkspaceKind, VcsChangeRequest } from '@shared/types/git'
import type { SessionDetail } from '@shared/types/session'
import { resolveDefaultWorktreeBaseRef, type WorktreeSendPlan } from '../lib/worktree-send-plan'
import type { WorktreePlanOverride } from '../state/worktree-plan-store'
import type { ReusableProjectWorktree } from './useProjectWorktrees'

export interface UseSessionContextRowInput {
  readonly sessionId: SessionId | null
  readonly projectPath: string | null
  readonly isFirstMessage: boolean
  readonly session: Pick<
    SessionDetail,
    | 'workspaceKind'
    | 'worktreePath'
    | 'worktreeBranch'
    | 'worktreeBaseRef'
    | 'worktreeStartFromOrigin'
  > | null
  readonly defaultWorkspaceKind: WorkspaceKind
  readonly defaultStartFromOrigin?: boolean
}

export interface SessionContextRowCoreState {
  readonly visible: boolean
  readonly editable: boolean
  readonly workspaceKind: WorkspaceKind
  readonly baseRef: string | null
  readonly worktreeBranch?: string
  readonly worktreePath: string | null
  readonly startFromOrigin: boolean
  readonly customBranch?: string | null
  readonly existingWorkspaceId?: string | null
  readonly existingWorktreePath?: string | null
  readonly reusableWorktrees?: readonly ReusableProjectWorktree[]
  readonly branchNames: readonly string[]
  readonly changeRequests: readonly VcsChangeRequest[]
  readonly sendPlan: WorktreeSendPlan
  readonly setWorkspaceKind: (mode: WorkspaceKind) => void
  readonly setBaseRef: (baseRef: string) => void
  readonly setStartFromOrigin: (startFromOrigin: boolean) => void
  readonly setCustomBranch?: (branch: string | null) => void
  readonly selectExistingWorktree?: (worktree: ReusableProjectWorktree) => void
  readonly loadChangeRequests: () => Promise<void>
  readonly checkoutChangeRequest: (headRef: string) => Promise<boolean>
  readonly recreateWorktree: () => Promise<boolean>
  readonly switchToLocalMode: () => void
}

function resolveDefaultBaseRef(
  session: UseSessionContextRowInput['session'],
  workspaceKind: WorkspaceKind,
  currentBranch: string | null,
  defaultBaseBranch: string | null,
) {
  if (session?.worktreeBaseRef) return session.worktreeBaseRef
  const preferred = workspaceKind === 'worktree' ? defaultBaseBranch : currentBranch
  return preferred ?? resolveDefaultWorktreeBaseRef({ currentBranch })
}

function resolveWorktreeFields(
  workspaceKind: WorkspaceKind,
  override: WorktreePlanOverride | undefined,
) {
  if (workspaceKind !== 'worktree') {
    return { customBranch: null, existingWorkspaceId: null, existingWorktreePath: null }
  }
  return {
    customBranch: override?.customBranch ?? null,
    existingWorkspaceId: override?.existingWorkspaceId ?? null,
    existingWorktreePath: override?.existingWorktreePath ?? null,
  }
}

function resolveEffectiveStartFromOrigin(
  workspaceKind: WorkspaceKind,
  override: WorktreePlanOverride | undefined,
  session: UseSessionContextRowInput['session'],
  defaultStartFromOrigin: boolean,
) {
  if (override?.startFromOrigin !== undefined) return override.startFromOrigin
  if (session?.workspaceKind === 'worktree' && session.worktreeStartFromOrigin !== undefined) {
    return session.worktreeStartFromOrigin
  }
  return workspaceKind === 'worktree' ? defaultStartFromOrigin : false
}

export function existingWorktreeClearPatch(override: WorktreePlanOverride | undefined) {
  return (
    override?.existingWorkspaceId || override?.existingWorktreePath
      ? { existingWorkspaceId: null, existingWorktreePath: null }
      : {}
  ) satisfies WorktreePlanOverride
}

export function resolveActiveExistingWorktree(
  effectivePlan: {
    readonly existingWorkspaceId: string | null
    readonly existingWorktreePath: string | null
  },
  projectWorktrees: {
    readonly loaded: boolean
    readonly worktrees: readonly ReusableProjectWorktree[]
  },
) {
  const { existingWorkspaceId, existingWorktreePath } = effectivePlan
  if (!existingWorkspaceId || !projectWorktrees.loaded) {
    return { existingWorkspaceId, existingWorktreePath }
  }
  const stillPresent = projectWorktrees.worktrees.some(
    (wt) => wt.workspaceId === existingWorkspaceId,
  )
  return stillPresent
    ? { existingWorkspaceId, existingWorktreePath }
    : { existingWorkspaceId: null, existingWorktreePath: null }
}

export function resolveEffectivePlan(
  override: WorktreePlanOverride | undefined,
  session: UseSessionContextRowInput['session'],
  defaultWorkspaceKind: WorkspaceKind,
  currentBranch: string | null,
  defaultBaseBranch: string | null = currentBranch,
  defaultStartFromOrigin = false,
) {
  const workspaceKind = override?.workspaceKind ?? session?.workspaceKind ?? defaultWorkspaceKind
  const baseRef =
    override?.baseRef !== undefined
      ? override.baseRef
      : resolveDefaultBaseRef(session, workspaceKind, currentBranch, defaultBaseBranch)
  const worktreeBranch =
    override?.baseRef === undefined && workspaceKind === 'worktree'
      ? session?.worktreeBranch
      : undefined
  return {
    workspaceKind,
    baseRef,
    startFromOrigin: resolveEffectiveStartFromOrigin(
      workspaceKind,
      override,
      session,
      defaultStartFromOrigin,
    ),
    ...resolveWorktreeFields(workspaceKind, override),
    ...(worktreeBranch === undefined ? {} : { worktreeBranch }),
  }
}
