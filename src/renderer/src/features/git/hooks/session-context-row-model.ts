import type { SessionId } from '@shared/types/brand'
import type { WorkspaceKind, VcsChangeRequest } from '@shared/types/git'
import type { SessionDetail } from '@shared/types/session'
import { resolveDefaultWorktreeBaseRef, type WorktreeSendPlan } from '../lib/worktree-send-plan'
import type { WorktreePlanOverride } from '../state/worktree-plan-store'

export interface UseSessionContextRowInput {
  readonly sessionId: SessionId | null
  readonly projectPath: string | null
  readonly isFirstMessage: boolean
  readonly session: Pick<
    SessionDetail,
    'workspaceKind' | 'worktreePath' | 'worktreeBaseRef' | 'worktreeStartFromOrigin'
  > | null
  readonly defaultWorkspaceKind: WorkspaceKind
  readonly defaultStartFromOrigin?: boolean
}

export interface SessionContextRowCoreState {
  readonly visible: boolean
  readonly editable: boolean
  readonly workspaceKind: WorkspaceKind
  readonly baseRef: string | null
  readonly worktreePath: string | null
  readonly startFromOrigin: boolean
  readonly branchNames: readonly string[]
  readonly changeRequests: readonly VcsChangeRequest[]
  readonly sendPlan: WorktreeSendPlan
  readonly setWorkspaceKind: (mode: WorkspaceKind) => void
  readonly setBaseRef: (baseRef: string) => void
  readonly setStartFromOrigin: (startFromOrigin: boolean) => void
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
  const fallbackStartFromOrigin = workspaceKind === 'worktree' ? defaultStartFromOrigin : false
  // SQLite stores worktree_start_from_origin as 0 on local Sessions; only treat it as a saved
  // choice when the Session itself is already in worktree mode.
  const sessionStartFromOrigin =
    session?.workspaceKind === 'worktree' ? session.worktreeStartFromOrigin : undefined
  return {
    workspaceKind,
    baseRef,
    startFromOrigin: override?.startFromOrigin ?? sessionStartFromOrigin ?? fallbackStartFromOrigin,
  }
}
