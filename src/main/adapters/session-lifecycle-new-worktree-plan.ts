import type { ProjectLifecycleCommand } from '@shared/types/session-lifecycle'
import { sessionWorktreeBranchForId } from '@shared/utils/worktree'
import * as Effect from 'effect/Effect'
import { buildDeterministicWorktreeFolderName } from '../domain/worktree-naming/worktree-branch-naming'
import { SessionLifecyclePreparationError } from '../errors'
import type { SessionLifecycleWorkspacePlan } from '../ports/session-lifecycle-repository'
import { resolveWorkspaceWorktreePath } from '../services/git/session-worktree-path'
import { loadWorkspaceHandoff } from './git/workspace-handoff-module'

export interface PrepareLifecycleWorkspacePlanOptions {
  readonly defaultStartFromOrigin?: boolean
  readonly configuredWorktreesRoot?: string | null
}

interface NewWorktreeSelection {
  readonly mode: string
  readonly baseRef?: string
  readonly startFromOrigin?: boolean
  readonly branch?: string
  readonly folderHint?: string
  readonly carryUncommittedChanges?: boolean
}

function commandObjectiveText(command: ProjectLifecycleCommand) {
  if ('objective' in command) return command.objective.trim()
  if (command.operation === 'spawn') return command.delegation.objective.trim()
  return undefined
}

function resolveNewWorktreeFolderName(
  command: ProjectLifecycleCommand,
  selection: NewWorktreeSelection,
  workspaceId: string,
) {
  const customBranch = selection.branch?.trim()
  const explicitHint = selection.folderHint?.trim()
  const prompt = explicitHint || commandObjectiveText(command)
  if (!customBranch && !prompt) return undefined
  return buildDeterministicWorktreeFolderName({
    workspaceId,
    ...(customBranch ? { customBranch } : {}),
    ...(prompt ? { prompt } : {}),
  })
}

export function newWorktreeWorkspacePlan(
  command: ProjectLifecycleCommand,
  selection: NewWorktreeSelection,
  projectPath: string,
  workspaceId: string,
  options: PrepareLifecycleWorkspacePlanOptions,
) {
  const startFromOrigin =
    selection.startFromOrigin !== undefined
      ? selection.startFromOrigin
      : options.defaultStartFromOrigin
  const customBranch = selection.branch?.trim()
  const folderName = resolveNewWorktreeFolderName(command, selection, workspaceId)
  const workingPath = resolveWorkspaceWorktreePath(projectPath, workspaceId, {
    ...(options.configuredWorktreesRoot !== undefined
      ? { configuredRoot: options.configuredWorktreesRoot }
      : {}),
    ...(folderName ? { folderName } : {}),
  })
  const baseWorkspace = {
    id: workspaceId,
    projectPath,
    kind: 'managed-worktree' as const,
    workingPath,
    lifecycleState: 'pending' as const,
    worktreeBranch: customBranch || sessionWorktreeBranchForId(workspaceId),
  }
  if (!selection.carryUncommittedChanges) {
    return Effect.succeed<SessionLifecycleWorkspacePlan>({
      mode: 'provisioned',
      workspace: {
        ...baseWorkspace,
        ...(selection.baseRef ? { worktreeBaseRef: selection.baseRef } : {}),
        ...(startFromOrigin !== undefined ? { worktreeStartFromOrigin: startFromOrigin } : {}),
      },
    })
  }
  return Effect.tryPromise({
    try: async () => {
      const handoff = await loadWorkspaceHandoff()
      return handoff.captureNewWorkspaceSeed({
        projectPath,
        workingPath: projectPath,
        workspaceId,
      })
    },
    catch: (cause) =>
      new SessionLifecyclePreparationError({ operation: 'capture-worktree-carry-seed', cause }),
  }).pipe(
    Effect.map(
      (seed) =>
        ({
          mode: 'provisioned',
          workspace: {
            ...baseWorkspace,
            // Carrying uncommitted changes always forks from the opened checkout's exact HEAD commit
            // so the captured seed applies cleanly without base-ref drift.
            worktreeBaseRef: seed.sourceHead,
            worktreeStartFromOrigin: false,
            handoffSeedRef: seed.snapshotRef,
            handoffSeedBaseRef: seed.sourceHead,
            handoffSeedState: 'pending',
          },
        }) satisfies SessionLifecycleWorkspacePlan,
    ),
  )
}

/** Releases a captured carry-changes seed when session creation fails or is discarded before commit. */
export function releaseProvisionedCarrySeed(plan: SessionLifecycleWorkspacePlan | undefined) {
  if (
    plan?.mode !== 'provisioned' ||
    plan.workspace.kind !== 'managed-worktree' ||
    !plan.workspace.handoffSeedRef
  ) {
    return Effect.void
  }
  const { projectPath, handoffSeedRef } = plan.workspace
  return Effect.tryPromise({
    try: async () =>
      (await loadWorkspaceHandoff()).releaseWorkspaceHandoffSeed(projectPath, handoffSeedRef),
    catch: () => undefined,
  }).pipe(Effect.ignore)
}
