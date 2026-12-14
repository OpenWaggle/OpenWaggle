import { createHash } from 'node:crypto'
import { SessionWorkspaceHandoffPreparationError } from '../../ports/session-workspace-handoff-service'
import { createLogger } from '../../logger'
import { GitMutationLockBusyError } from '../../services/git/mutation-lock-file'
import { runGit } from './run-git'
import { beforeFirstWrite, leftCheckoutUntouched } from './workspace-handoff-mutation'
import { WorkspaceHandoffSubmoduleRefusal } from './workspace-handoff-submodule-refusal'
import {
  applyWorkspaceHandoffSeed,
  assertWorkspaceMatchesHandoffSeed,
  captureWorkspaceHandoffSeed,
  releaseWorkspaceHandoffSeed,
} from './workspace-handoff-snapshot'

const logger = createLogger('session-workspace-handoff')
const WORKSPACE_ID_DIGEST_LENGTH = 32

export function preparedWorkspaceId(input: {
  readonly callerId: string
  readonly sessionId: string
  readonly idempotencyKey: string
}) {
  const digest = createHash('sha256')
    .update(`${input.callerId}\0${input.sessionId}\0${input.idempotencyKey}`)
    .digest('hex')
    .slice(0, WORKSPACE_ID_DIGEST_LENGTH)
  return `workspace-${digest}`
}

/**
 * A refused handoff as the Session Host reports it. A submodule that cannot be carried, and a
 * repository another OpenWaggle process kept, get a code of their own instead of the caller's.
 * The sentence goes to the client in the rejected outcome, and every refusal leaves a warning in
 * the Host's log, so it can be found afterwards without the client.
 */
export function handoffPreparationError(
  code: SessionWorkspaceHandoffPreparationError['code'],
  cause: unknown,
) {
  if (cause instanceof WorkspaceHandoffSubmoduleRefusal) {
    logger.warn('Workspace handoff refused for a submodule', {
      submodule: cause.submodule,
      reason: cause.reason,
      message: cause.message,
    })
    return new SessionWorkspaceHandoffPreparationError({
      code: 'workspace_submodule_refused',
      cause,
    })
  }
  const refused = new SessionWorkspaceHandoffPreparationError({
    // Nothing failed: another OpenWaggle process has the repository, and the handoff did not start.
    code: cause instanceof GitMutationLockBusyError ? 'workspace_repository_busy' : code,
    cause,
  })
  logger.warn('Workspace handoff refused', {
    code: refused.code,
    message: cause instanceof Error ? cause.message : String(cause),
  })
  return refused
}

/**
 * Checks that the source still holds what was captured, then writes it into the target. A refusal
 * says whether the target was left as it was, which a caller needs to know before it rolls back.
 */
export async function applyToExistingWorkspace(input: {
  readonly projectPath: string
  readonly workingPath: string
  readonly sourceWorkingPath: string
  readonly sourceHead: string
  readonly snapshotRef: string
  /** The target as it was when the handoff was admitted. */
  readonly targetSnapshotRef: string
}) {
  try {
    await beforeFirstWrite(() =>
      assertWorkspaceMatchesHandoffSeed({
        projectPath: input.projectPath,
        workingPath: input.sourceWorkingPath,
        snapshotRef: input.snapshotRef,
      }),
    )
    await applyWorkspaceHandoffSeed({
      projectPath: input.projectPath,
      workingPath: input.workingPath,
      sourceHead: input.sourceHead,
      snapshotRef: input.snapshotRef,
      targetAtStart: input.targetSnapshotRef,
    })
  } catch (cause) {
    const refused = handoffPreparationError('workspace_target_transfer_failed', cause)
    throw new SessionWorkspaceHandoffPreparationError({
      code: refused.code,
      cause,
      targetUntouched: leftCheckoutUntouched(cause),
    })
  }
}

async function assertRequestedBaseRef(
  projectPath: string,
  requestedBaseRef: string | undefined,
  sourceHead: string,
) {
  if (!requestedBaseRef) return
  const result = await runGit(projectPath, [
    'rev-parse',
    '--verify',
    `${requestedBaseRef}^{commit}`,
  ])
  if (result.code !== 0 || result.stdout.trim() !== sourceHead) {
    throw new Error(
      'A Workspace handoff must start from the source Workspace HEAD; the requested base ref resolves elsewhere.',
    )
  }
}

export async function captureNewWorkspaceSeed(input: {
  readonly projectPath: string
  readonly workingPath: string
  readonly workspaceId: string
  readonly requestedBaseRef?: string
}) {
  let seed: Awaited<ReturnType<typeof captureWorkspaceHandoffSeed>>
  try {
    seed = await captureWorkspaceHandoffSeed(input)
  } catch (cause) {
    throw handoffPreparationError('workspace_snapshot_failed', cause)
  }
  try {
    await assertRequestedBaseRef(input.projectPath, input.requestedBaseRef, seed.sourceHead)
    return seed
  } catch (cause) {
    await releaseWorkspaceHandoffSeed(input.projectPath, seed.snapshotRef)
    throw handoffPreparationError('workspace_base_ref_mismatch', cause)
  }
}

export async function captureExistingWorkspaceSeeds(input: {
  readonly projectPath: string
  readonly sourceWorkingPath: string
  readonly targetWorkingPath: string
  readonly transferId: string
}) {
  let source: Awaited<ReturnType<typeof captureWorkspaceHandoffSeed>>
  let target: Awaited<ReturnType<typeof captureWorkspaceHandoffSeed>> | undefined
  try {
    source = await captureWorkspaceHandoffSeed({
      projectPath: input.projectPath,
      workingPath: input.sourceWorkingPath,
      workspaceId: `${input.transferId}-source`,
    })
  } catch (cause) {
    throw handoffPreparationError('workspace_snapshot_failed', cause)
  }
  try {
    target = await captureWorkspaceHandoffSeed({
      projectPath: input.projectPath,
      workingPath: input.targetWorkingPath,
      workspaceId: `${input.transferId}-target`,
      incoming: source.snapshotRef,
    })
    if (target.sourceHead !== source.sourceHead) {
      throw new Error('Target Workspace history changed before handoff admission.')
    }
    return { source, target }
  } catch (cause) {
    await Promise.all([
      releaseWorkspaceHandoffSeed(input.projectPath, source.snapshotRef),
      ...(target ? [releaseWorkspaceHandoffSeed(input.projectPath, target.snapshotRef)] : []),
    ])
    throw handoffPreparationError('workspace_snapshot_failed', cause)
  }
}
