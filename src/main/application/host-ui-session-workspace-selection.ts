function trimmedOrNull(value: string | null | undefined) {
  const trimmed = value?.trim()
  return trimmed ? trimmed : null
}

interface WorktreePlanInput {
  readonly workspaceKind?: 'local' | 'worktree'
  readonly baseRef?: string | null
  readonly startFromOrigin?: boolean
  readonly customBranch?: string | null
  readonly existingWorkspaceId?: string | null
  readonly folderHint?: string | null
  readonly carryUncommittedChanges?: boolean
}

function buildNewWorktreeSelection(
  worktreePlan: WorktreePlanInput | undefined,
  defaultStartFromOrigin: boolean,
) {
  const branch = trimmedOrNull(worktreePlan?.customBranch)
  const folderHint = trimmedOrNull(worktreePlan?.folderHint)
  return {
    mode: 'new-worktree' as const,
    ...(worktreePlan?.baseRef ? { baseRef: worktreePlan.baseRef } : {}),
    startFromOrigin: worktreePlan?.startFromOrigin ?? defaultStartFromOrigin,
    ...(branch ? { branch } : {}),
    ...(folderHint ? { folderHint } : {}),
    ...(worktreePlan?.carryUncommittedChanges ? { carryUncommittedChanges: true } : {}),
  }
}

export function resolveCreateWorkspaceSelection(
  worktreePlan: WorktreePlanInput | undefined,
  defaultWorkspaceKind: 'local' | 'worktree',
  defaultStartFromOrigin: boolean,
) {
  const workspaceKind = worktreePlan?.workspaceKind ?? defaultWorkspaceKind
  if (workspaceKind !== 'worktree') {
    return { mode: 'local' } as const
  }
  const existingWorkspaceId = trimmedOrNull(worktreePlan?.existingWorkspaceId)
  if (existingWorkspaceId) {
    return { mode: 'existing', workspaceId: existingWorkspaceId } as const
  }
  return buildNewWorktreeSelection(worktreePlan, defaultStartFromOrigin)
}
