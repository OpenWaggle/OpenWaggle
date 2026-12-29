import type { ProjectLifecycleCommand } from '@shared/types/session-lifecycle'
import { sessionWorktreeBranchForId } from '@shared/utils/worktree'
import * as Effect from 'effect/Effect'
import { buildDeterministicWorktreeFolderName } from '../domain/worktree-naming/worktree-branch-naming'
import type { SessionLifecycleWorkspacePlan } from '../ports/session-lifecycle-repository'
import { resolveWorkspaceWorktreePath } from '../services/git/session-worktree-path'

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
  return Effect.succeed<SessionLifecycleWorkspacePlan>({
    mode: 'provisioned',
    workspace: {
      id: workspaceId,
      projectPath,
      kind: 'managed-worktree',
      workingPath,
      lifecycleState: 'pending',
      worktreeBranch: customBranch || sessionWorktreeBranchForId(workspaceId),
      ...(selection.baseRef ? { worktreeBaseRef: selection.baseRef } : {}),
      ...(startFromOrigin !== undefined ? { worktreeStartFromOrigin: startFromOrigin } : {}),
    },
  })
}
