import type { SessionWorktreePlan } from '@shared/types/session'
import type { snapshotDraftWorktreePlan } from '@/features/git'

const FOLDER_HINT_MAX_CHARS = 200

function trimmed(value: string | null | undefined) {
  const next = value?.trim()
  return next ? next : null
}

function worktreeExtras(
  plan: ReturnType<typeof snapshotDraftWorktreePlan> extends infer T
    ? T extends { readonly plan: infer P }
      ? P
      : never
    : never,
  promptText: string | undefined,
) {
  const existingWorkspaceId = trimmed(plan.existingWorkspaceId)
  if (existingWorkspaceId) return { existingWorkspaceId }
  const customBranch = trimmed(plan.customBranch)
  const folderHint = trimmed(promptText?.slice(0, FOLDER_HINT_MAX_CHARS))
  const carryUncommittedChanges = plan.carryUncommittedChanges === true
  return {
    ...(customBranch ? { customBranch } : {}),
    ...(folderHint ? { folderHint } : {}),
    ...(carryUncommittedChanges ? { carryUncommittedChanges: true } : {}),
  }
}

export function buildSessionWorktreePlan(
  snapshot: ReturnType<typeof snapshotDraftWorktreePlan>,
  promptText?: string,
) {
  const workspaceKind = snapshot?.plan.workspaceKind
  if (!snapshot || !workspaceKind) return undefined
  if (workspaceKind !== 'worktree') {
    return {
      workspaceKind,
      baseRef: snapshot.plan.baseRef ?? null,
      startFromOrigin: snapshot.plan.startFromOrigin ?? false,
    } satisfies SessionWorktreePlan
  }
  const extras = worktreeExtras(snapshot.plan, promptText)
  return {
    workspaceKind,
    baseRef: snapshot.plan.baseRef ?? null,
    startFromOrigin:
      'carryUncommittedChanges' in extras ? false : (snapshot.plan.startFromOrigin ?? false),
    ...extras,
  } satisfies SessionWorktreePlan
}
