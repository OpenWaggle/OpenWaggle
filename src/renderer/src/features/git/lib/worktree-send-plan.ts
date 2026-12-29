import { SESSION_WORKTREE_MISSING_MESSAGE } from '@shared/domain/session-worktree-messages'
import type { WorkspaceKind } from '@shared/types/git'

/**
 * Pure send-gating logic for the composer context strip (WS1b, ADR 0010).
 *
 * On the first message of a worktree-mode session that has no Session worktree
 * yet, a Worktree base ref must be resolvable or the send is blocked. It never
 * silently falls back to running in the opened checkout: that would put the agent
 * in the user's real working tree while the UI claims isolation.
 */
export interface WorktreeSendPlanInput {
  readonly isFirstMessage: boolean
  readonly workspaceKind: WorkspaceKind
  readonly hasWorktree: boolean
  readonly baseRef: string | null
  /** Set when attaching the new Session to an existing ready managed worktree. */
  readonly existingWorkspaceId?: string | null
  /**
   * False when a worktree path is recorded for this session but no longer exists on
   * disk. Undefined while unknown (not yet checked), which must not block a send.
   */
  readonly worktreeExists?: boolean
}

export type WorktreeSendPlan =
  | { readonly kind: 'proceed' }
  | { readonly kind: 'create-worktree'; readonly baseRef: string }
  | { readonly kind: 'blocked'; readonly reason: string }
  /**
   * The recorded worktree is gone. Distinct from `blocked` because the user is offered
   * a choice rather than merely told no.
   */
  | { readonly kind: 'worktree-missing'; readonly reason: string }

export const WORKTREE_BASE_REF_REQUIRED = 'Select a base branch before sending in worktree mode.'

export const WORKTREE_MISSING_REASON = SESSION_WORKTREE_MISSING_MESSAGE

/**
 * Decide whether a send proceeds directly, must first birth a Session worktree
 * off a chosen base ref, or is blocked because no base ref is resolvable.
 */
export function resolveWorktreeSendPlan(input: WorktreeSendPlanInput) {
  /*
   * A worktree that vanished stops the send. Recreating it silently would hand the
   * agent an empty tree while the session's earlier work is gone, with nothing in the
   * UI saying so, so the user chooses: recreate, or run in the opened checkout.
   */
  if (input.workspaceKind === 'worktree' && input.hasWorktree && input.worktreeExists === false) {
    return { kind: 'worktree-missing', reason: WORKTREE_MISSING_REASON } satisfies WorktreeSendPlan
  }

  const shouldCreateWorktree =
    input.isFirstMessage &&
    input.workspaceKind === 'worktree' &&
    !input.hasWorktree &&
    !input.existingWorkspaceId
  if (!shouldCreateWorktree) return { kind: 'proceed' } satisfies WorktreeSendPlan

  const baseRef = input.baseRef?.trim()
  if (!baseRef) {
    return { kind: 'blocked', reason: WORKTREE_BASE_REF_REQUIRED } satisfies WorktreeSendPlan
  }
  return { kind: 'create-worktree', baseRef } satisfies WorktreeSendPlan
}

/**
 * The default Worktree base ref for a fresh worktree-mode session: prefers the repository's
 * default branch (local first, then remote), falling back to the currently checked-out branch,
 * otherwise null (which blocks send until chosen).
 */
export function resolveDefaultWorktreeBaseRef(
  branchList: {
    readonly currentBranch: string | null
    readonly branches?: readonly {
      readonly name: string
      readonly isDefault?: boolean
      readonly isRemote?: boolean
    }[]
  } | null,
) {
  if (!branchList) return null
  const branches = branchList.branches ?? []
  const defaultLocal = branches.find((branch) => branch.isDefault === true && !branch.isRemote)
  if (defaultLocal?.name.trim()) return defaultLocal.name.trim()
  const defaultRemote = branches.find((branch) => branch.isDefault === true)
  if (defaultRemote?.name.trim()) return defaultRemote.name.trim()
  return branchList.currentBranch?.trim() || null
}
