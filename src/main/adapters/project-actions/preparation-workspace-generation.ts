import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import { worktreePreparationHeadline } from '@shared/domain/worktree-preparation-messages'
import {
  isSameDurableDirectoryIdentity,
  type WorkspaceDirectoryIdentity,
  type WorkspaceGenerationCheck,
} from '../../domain/workspace-generation'
import { createLogger } from '../../logger'
import { runPlatformEffect } from '../../platform/platform-services'
import { realPathAsStored } from '../filesystem/real-path-as-stored'
import type { ActionRunWorkspace } from '../../ports/action-run-service'
import { actionWorkspaceIdentity } from './action-manifest-file'
import type { StoredWorkspacePreparation } from './preparation-persistence'
import { EMPTY_PREPARATION_EXECUTION } from './workspace-preparation-model'
import { isPlatformFailure } from '../../platform/platform-file-errors'

export function resetPreparationForBirth(state: StoredWorkspacePreparation) {
  return {
    workspaceId: state.workspaceId,
    revision: state.revision + 1,
    snapshot: state.snapshot,
    setup: EMPTY_PREPARATION_EXECUTION,
    cleanup: EMPTY_PREPARATION_EXECUTION,
    environment: {},
    awaitingWorktreeBirth: true,
    awaitingWorktreeBirthSince: Date.now(),
  } satisfies StoredWorkspacePreparation
}

/**
 * A birth prepared again, for a retry or over a pending birth saved before the time was recorded:
 * only a folder made after this attempt may be recorded for it.
 */
export function refreshPendingBirth(state: StoredWorkspacePreparation) {
  return { ...state, revision: state.revision + 1, awaitingWorktreeBirthSince: Date.now() }
}

/** Setup is still owed for a birth a run recorded (`runBirthSetupOwed`). */
export function owesRunBirthSetup(state: StoredWorkspacePreparation | null) {
  return (
    state?.runBirthSetupOwed === true &&
    state.setup.status !== 'succeeded' &&
    state.setup.status !== 'skipped'
  )
}

/** Drops `runBirthSetupOwed` once setup has succeeded or been skipped. */
export function settleRunBirthSetup(state: StoredWorkspacePreparation) {
  if (!state.runBirthSetupOwed || owesRunBirthSetup(state)) return state
  const { runBirthSetupOwed: _settled, ...settled } = state
  return settled
}

export function isPendingPreparationBirth(state: StoredWorkspacePreparation) {
  return (
    state.awaitingWorktreeBirth === true &&
    state.setup.status === 'idle' &&
    state.cleanup.status === 'idle'
  )
}

export function readPreparationWorkspaceIdentity(workspacePath: string) {
  return runPlatformEffect(
    realPathAsStored(workspacePath).pipe(
      Effect.flatMap(actionWorkspaceIdentity),
      // A missing folder, a file on the way there or a looping link: no folder to record.
      Effect.catchIf(
        (error) => isPlatformFailure(error, 'NotFound', 'BadResource'),
        () => Effect.succeed(null),
      ),
    ),
  )
}

/**
 * A new preparation with nothing run yet, tied to the folder at the path when there is one.
 *
 * At the project path it records no folder and no pending birth. A local Workspace runs there
 * and never has a worktree birth; a managed worktree that does not exist yet also uses the project
 * path, and `prepareBirth` marks its birth pending right before `git worktree add` runs. Writing
 * `awaitingWorktreeBirth` here claimed a pending birth for every local Workspace (issue #353).
 */
export async function freshPreparationState(
  workspace: ActionRunWorkspace,
  snapshot: StoredWorkspacePreparation['snapshot'],
  revision: number,
  previous: StoredWorkspacePreparation | null = null,
) {
  const atProjectPath = workspace.workspacePath === workspace.projectPath
  const identity = atProjectPath
    ? null
    : await readPreparationWorkspaceIdentity(workspace.workspacePath)
  return {
    workspaceId: workspace.workspaceId,
    revision,
    snapshot,
    setup: EMPTY_PREPARATION_EXECUTION,
    cleanup: EMPTY_PREPARATION_EXECUTION,
    environment: {},
    ...(identity ? { workspaceIdentity: identity } : {}),
    // A missing worktree folder is still a pending birth: only the project path is never one.
    ...(!identity && !atProjectPath
      ? { awaitingWorktreeBirth: true, awaitingWorktreeBirthSince: Date.now() }
      : {}),
    // Choosing another profile for the same folder keeps the setup a run's birth still owes.
    ...(identity && owesRunBirthSetup(previous) ? { runBirthSetupOwed: true as const } : {}),
  } satisfies StoredWorkspacePreparation
}

export function withRecordedBirth(
  existing: StoredWorkspacePreparation,
  identity: WorkspaceDirectoryIdentity,
) {
  const { awaitingWorktreeBirthSince: _since, ...state } = existing
  return {
    ...state,
    revision: existing.revision + 1,
    workspaceIdentity: identity,
    awaitingWorktreeBirth: false,
  } satisfies StoredWorkspacePreparation
}

export async function completePreparationBirth(
  workspace: ActionRunWorkspace,
  existing: StoredWorkspacePreparation,
  save: (
    state: StoredWorkspacePreparation,
    previousRevision: number,
  ) => Promise<StoredWorkspacePreparation>,
) {
  if (!existing.awaitingWorktreeBirth || workspace.workspacePath === workspace.projectPath) {
    return existing
  }
  const identity = await readPreparationWorkspaceIdentity(workspace.workspacePath)
  if (!identity) return existing
  return save(withRecordedBirth(existing, identity), existing.revision)
}

const logger = createLogger('workspace-preparation')

/** A permission or I/O error reading the worktree, logged and named with its path. */
export function unreadableWorktreeError(workspace: ActionRunWorkspace, error: unknown) {
  const { workspacePath } = workspace
  const reason = error instanceof Error ? error.message : String(error)
  logger.warn('Could not check the worktree against its saved preparation', {
    workspaceId: workspace.workspaceId,
    workspacePath,
    error: reason,
  })
  // The shared headline keeps the chat card from reading the path as another kind of error.
  return new Error(
    `${worktreePreparationHeadline('cannot be checked against')}: ${workspacePath} could not be read (${reason}). Check that you can open this folder and the folders above it, then try again.`,
    { cause: error },
  )
}

/**
 * Whether anything is at the path. A looping link or a file on the way there counts as
 * something: Recreate worktree cannot create a folder under either until it is removed.
 */
function pathExists(workspacePath: string) {
  return runPlatformEffect(
    FileSystem.FileSystem.use((fs) => fs.lstat(workspacePath)).pipe(
      Effect.as(true),
      Effect.catchIf(
        (error) => isPlatformFailure(error, 'NotFound', 'BadResource'),
        (error) => Effect.succeed(!isPlatformFailure(error, 'NotFound')),
      ),
    ),
  )
}

async function observeGeneration(workspacePath: string, recorded: WorkspaceDirectoryIdentity) {
  const observed = await readPreparationWorkspaceIdentity(workspacePath)
  if (!observed) {
    const reason = (await pathExists(workspacePath)) ? 'not-a-folder' : 'missing'
    const check: WorkspaceGenerationCheck = {
      status: 'unreadable',
      workspacePath,
      reason,
      recorded,
    }
    return check
  }
  const check: WorkspaceGenerationCheck = isSameDurableDirectoryIdentity(observed, recorded)
    ? { status: 'current' }
    : { status: 'replaced', workspacePath, recorded, observed }
  return check
}

/**
 * Runs, worktree removal and the retained-preparation list all check here. A missing or replaced
 * folder is a result; a permission or I/O error reading it is thrown with the worktree path.
 */
export async function inspectPreparationGeneration(
  workspace: ActionRunWorkspace,
  state: StoredWorkspacePreparation | null,
) {
  const { workspacePath } = workspace
  const recorded = state?.workspaceIdentity
  if (!recorded) {
    const check: WorkspaceGenerationCheck = state?.awaitingWorktreeBirth
      ? { status: 'awaiting-birth', workspacePath }
      : { status: 'unrecorded', workspacePath }
    return check
  }
  try {
    return await observeGeneration(workspacePath, recorded)
  } catch (error) {
    throw unreadableWorktreeError(workspace, error)
  }
}
