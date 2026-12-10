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

export function resolveEffectivePlan(
  override: WorktreePlanOverride | undefined,
  session: UseSessionContextRowInput['session'],
  defaultWorkspaceKind: WorkspaceKind,
  currentBranch: string | null,
) {
  const defaultBaseRef =
    session?.worktreeBaseRef ?? resolveDefaultWorktreeBaseRef({ currentBranch })
  return {
    workspaceKind: override?.workspaceKind ?? session?.workspaceKind ?? defaultWorkspaceKind,
    baseRef: override?.baseRef !== undefined ? override.baseRef : defaultBaseRef,
    startFromOrigin: override?.startFromOrigin ?? session?.worktreeStartFromOrigin ?? false,
  }
}
