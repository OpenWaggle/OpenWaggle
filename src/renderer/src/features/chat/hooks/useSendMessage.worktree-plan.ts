import type { SessionWorktreePlan } from '@shared/types/session'
import type { snapshotDraftWorktreePlan } from '@/features/git'

const FOLDER_HINT_MAX_CHARS = 200

function trimmed(value: string | null | undefined) {
  const next = value?.trim()
  return next ? next : null
}

function resolveFolderHint(
  workspaceKind: 'local' | 'worktree',
  existingWorkspaceId: string | null,
  promptText: string | undefined,
) {
  if (workspaceKind !== 'worktree' || existingWorkspaceId) return null
  return trimmed(promptText?.slice(0, FOLDER_HINT_MAX_CHARS))
}

export function buildSessionWorktreePlan(
  snapshot: ReturnType<typeof snapshotDraftWorktreePlan>,
  promptText?: string,
) {
  const workspaceKind = snapshot?.plan.workspaceKind
  if (!snapshot || !workspaceKind) return undefined
  const isWorktree = workspaceKind === 'worktree'
  const existingWorkspaceId = isWorktree ? trimmed(snapshot.plan.existingWorkspaceId) : null
  const customBranch =
    isWorktree && !existingWorkspaceId ? trimmed(snapshot.plan.customBranch) : null
  const folderHint = resolveFolderHint(workspaceKind, existingWorkspaceId, promptText)
  return {
    workspaceKind,
    baseRef: snapshot.plan.baseRef ?? null,
    startFromOrigin: snapshot.plan.startFromOrigin ?? false,
    ...(customBranch ? { customBranch } : {}),
    ...(existingWorkspaceId ? { existingWorkspaceId } : {}),
    ...(folderHint ? { folderHint } : {}),
  } satisfies SessionWorktreePlan
}
