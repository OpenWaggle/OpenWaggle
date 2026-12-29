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
  readonly dirtyFileCount?: number
  readonly carryUncommittedChanges?: boolean
  readonly branchNames: readonly string[]
  readonly changeRequests: readonly VcsChangeRequest[]
  readonly sendPlan: WorktreeSendPlan
  readonly setWorkspaceKind: (mode: WorkspaceKind) => void
  readonly setBaseRef: (baseRef: string) => void
  readonly setStartFromOrigin: (startFromOrigin: boolean) => void
  readonly setCustomBranch?: (branch: string | null) => void
  readonly selectExistingWorktree?: (worktree: ReusableProjectWorktree) => void
  readonly setCarryUncommittedChanges?: (carry: boolean) => void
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
  return (
    session?.worktreeBaseRef ||
    (workspaceKind === 'worktree' ? defaultBaseBranch : currentBranch) ||
    resolveDefaultWorktreeBaseRef({ currentBranch })
  )
}

const CR_REF = 'refs/openwaggle/change-requests/'

function resolveHydratedCustomBranch(
  session: UseSessionContextRowInput['session'],
  existingWorkspaceId: string | null,
) {
  if (existingWorkspaceId || !session || session.worktreePath != null) return null
  if (session.worktreeBaseRef?.startsWith(CR_REF)) return null
  return session.worktreeBranch ?? null
}

function resolveWorktreeFields(
  workspaceKind: WorkspaceKind,
  override: WorktreePlanOverride | undefined,
  session: UseSessionContextRowInput['session'],
) {
  if (workspaceKind !== 'worktree') {
    return {
      customBranch: null,
      existingWorkspaceId: null,
      existingWorktreePath: null,
      carryUncommittedChanges: false,
    }
  }
  const existingWorkspaceId = override?.existingWorkspaceId ?? null
  return {
    customBranch:
      override?.customBranch !== undefined
        ? override.customBranch
        : resolveHydratedCustomBranch(session, existingWorkspaceId),
    existingWorkspaceId,
    existingWorktreePath: override?.existingWorktreePath ?? null,
    carryUncommittedChanges: existingWorkspaceId
      ? false
      : override?.carryUncommittedChanges === true,
  }
}

function resolveEffectiveStartFromOrigin(
  workspaceKind: WorkspaceKind,
  override: WorktreePlanOverride | undefined,
  session: UseSessionContextRowInput['session'],
  defaultStartFromOrigin: boolean,
) {
  return (
    override?.startFromOrigin ??
    (session?.workspaceKind === 'worktree' ? session.worktreeStartFromOrigin : undefined) ??
    (workspaceKind === 'worktree' ? defaultStartFromOrigin : false)
  )
}

export function existingWorktreeClearPatch(override: WorktreePlanOverride | undefined) {
  return (
    override?.existingWorkspaceId || override?.existingWorktreePath
      ? { existingWorkspaceId: null, existingWorktreePath: null }
      : {}
  ) satisfies WorktreePlanOverride
}

export function carryUncommittedChangesPatch(carry: boolean, currentBranch: string | null) {
  return {
    carryUncommittedChanges: carry,
    ...(carry
      ? { startFromOrigin: false, ...(currentBranch ? { baseRef: currentBranch } : {}) }
      : {}),
  } satisfies WorktreePlanOverride
}

export function selectExistingWorktreePatch(wt: ReusableProjectWorktree) {
  return {
    workspaceKind: 'worktree',
    existingWorkspaceId: wt.workspaceId,
    existingWorktreePath: wt.path,
    customBranch: null,
    carryUncommittedChanges: false,
  } satisfies WorktreePlanOverride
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
  return !existingWorkspaceId ||
    !projectWorktrees.loaded ||
    projectWorktrees.worktrees.some((wt) => wt.workspaceId === existingWorkspaceId)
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
    ...resolveWorktreeFields(workspaceKind, override, session),
    ...(worktreeBranch === undefined ? {} : { worktreeBranch }),
  }
}
