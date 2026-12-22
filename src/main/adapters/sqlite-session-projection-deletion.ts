import { SessionId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import { SessionProjectionRepositoryError } from '../errors'
import { createLogger } from '../logger'
import {
  NOTHING_KEPT,
  type SessionDeletionOptions,
  type SessionDeletionOutcome,
  type SessionProjectionRepositoryShape,
} from '../ports/session-projection-repository'
import { completeJournaledSessionFileDeletion } from '../store/session-details/file-deletion'
import type { SessionDeletionRecord } from '../store/session-details/session-deletion-journal'
import {
  removeSessionAttachmentsDirectory,
  removeStagedAttachmentFile,
} from '../utils/attachment-temp-directory'
import { forgetDeliveredProjectAttachmentCopies } from './session-control-chat-attachment-copies'
import { disposeDeletedSessionChatFolder } from './sqlite-session-chat-folder-disposal'
import {
  type DeletionDependencies,
  journaledTranscriptFile,
  logRecoveryFailure,
  pruneWorktreeForSession,
  removeTranscriptCopies,
} from './sqlite-session-deletion-steps'

const logger = createLogger('sqlite-session-projection/deletion')

async function commitPreparedSessionDeletion(
  input: DeletionDependencies,
  deletion: SessionDeletionRecord,
  id: SessionId,
) {
  try {
    const pruning = await pruneWorktreeForSession(input, deletion, id, 'delete', false, true)
    if (pruning.status === 'retained') {
      throw new Error(`Session deletion was refused to preserve its Workspace (${pruning.reason}).`)
    }
    return await input.store.commitSessionDeletion(id)
  } catch (error) {
    await input.store.abandonSessionDeletion(id)
    throw error
  }
}

/**
 * Puts the journaled checkpoint refs back after a failed cleanup. A restore that fails, as into a
 * project folder that is gone, is logged and must not hide why the cleanup failed.
 */
async function restoreRefsAfterFailedCleanup(
  input: DeletionDependencies,
  projectPath: string,
  refs: SessionDeletionRecord['checkpointRefs'],
  id: SessionId,
) {
  try {
    await input.restoreCheckpointRefs(projectPath, refs)
  } catch (restoreError) {
    logger.warn('Could not put checkpoint refs back after a failed Session cleanup', {
      sessionId: String(id),
      error: restoreError instanceof Error ? restoreError.message : String(restoreError),
    })
  }
}

/**
 * Deletes the Session's checkpoint refs and removes or keeps its worktree. A worktree that cannot
 * be dealt with puts the journaled refs back, and the deletion stays pending.
 */
async function cleanUpRefsAndWorktree(
  input: DeletionDependencies,
  deletion: SessionDeletionRecord,
  id: SessionId,
  recovering: boolean,
) {
  // The first pass already deleted the journaled refs before this step, so this call may find
  // none: what to put back is the journal's list.
  let removed = deletion.checkpointRefs.length > 0
  try {
    if (deletion.projectPath) {
      const removedNow = await input.deleteCheckpointRefs(deletion.projectPath, String(id))
      removed ||= removedNow.length > 0
    }
    const pruning = await pruneWorktreeForSession(
      input,
      deletion,
      id,
      'delete',
      true,
      false,
      recovering,
    )
    if (pruning.status === 'retained') {
      throw new Error(`Session cleanup could not remove its Workspace (${pruning.reason}).`)
    }
    // The project folder came back since an earlier try kept the worktree: nothing is kept now.
    if (pruning.keptWorktreePath === undefined && deletion.keptWorktreePath !== null) {
      await input.store.recordSessionDeletionKeptWorktree(id, null)
    }
  } catch (error) {
    if (deletion.projectPath && removed) {
      await restoreRefsAfterFailedCleanup(input, deletion.projectPath, deletion.checkpointRefs, id)
    }
    throw error
  }
}

async function deleteSessionDurably(
  input: DeletionDependencies,
  id: SessionId,
  recovering: boolean,
  options: SessionDeletionOptions,
) {
  const session = await input.store.getSessionDetail(id)
  let deletion = session
    ? await input.store.prepareSessionDeletion(
        id,
        await journaledTranscriptFile(input, session),
        options,
      )
    : await input.store.getSessionDeletion(id)
  if (!deletion) return NOTHING_KEPT
  if (deletion.phase === 'pi-file-cleanup-complete') {
    await input.store.abandonSessionDeletion(id)
    return { ...NOTHING_KEPT, keptWorktreePath: deletion.keptWorktreePath }
  }
  if (deletion.phase === 'prepared') {
    const committed = await commitPreparedSessionDeletion(input, deletion, id)
    await input.releaseHandoffSeeds(committed.unusedHandoffSeeds)
    await Promise.all(
      committed.stagedAttachmentIds.map((attachmentId) => removeStagedAttachmentFile(attachmentId)),
    )
    deletion = committed
  }
  if (deletion.phase === 'durable-delete-complete') {
    const removedRefs = deletion.projectPath
      ? await input.deleteCheckpointRefs(deletion.projectPath, String(id), (refs) =>
          input.store.prepareSessionCheckpointRefCleanup(id, refs),
        )
      : []
    deletion = { ...deletion, phase: 'checkpoint-ref-cleanup-pending', checkpointRefs: removedRefs }
  }
  let keptChatFolderPath: string | null = null
  if (deletion.phase === 'checkpoint-ref-cleanup-pending') {
    await cleanUpRefsAndWorktree(input, deletion, id, recovering)
    keptChatFolderPath = await disposeDeletedSessionChatFolder(input, deletion, id)
    forgetDeliveredProjectAttachmentCopies(String(id))
    await removeSessionAttachmentsDirectory(String(id))
    await input.store.markSessionDeletionExternalCleanupComplete(id)
  }
  const cleanup =
    deletion.phase === 'pi-file-cleanup-pending'
      ? deletion
      : await input.store.prepareSessionPiFileCleanup(id, deletion.piSessionFile)
  await completeJournaledSessionFileDeletion(cleanup.piSessionFile, cleanup.stagedPiSessionFile)
  await removeTranscriptCopies(input, cleanup)
  await input.store.markSessionPiFileCleanupComplete(id)
  await input.store.abandonSessionDeletion(id)
  // From the journal, so a worktree an earlier, interrupted try kept is named too.
  return {
    keptChatFolderPath,
    keptWorktreePath: cleanup.keptWorktreePath,
  } satisfies SessionDeletionOutcome
}

function recoverPendingDeletions(input: DeletionDependencies) {
  return Effect.promise(async () => {
    /*
     * A deletion from before the fix left its pending Workspace row, and the Host refuses to
     * remove a worktree whose Workspace is not ready: with the row gone, the deletion that is
     * still journaled finds no folder and ends. A failure here is logged, and recovery goes on.
     */
    try {
      await input.releaseHandoffSeeds(await input.store.forgetUnboundPendingWorktrees())
    } catch (error) {
      logger.warn('Could not forget the planned worktrees that no Session is bound to.', {
        error: String(error),
      })
    }
    for (const id of await input.store.listPendingSessionDeletions()) {
      try {
        const outcome = await deleteSessionDurably(input, id, true, {})
        if (outcome.keptWorktreePath !== null) {
          input.holdKeptWorktreeNotice?.({ sessionId: id, path: outcome.keptWorktreePath })
        }
      } catch (error) {
        await logRecoveryFailure(input, id, error)
      }
    }
  })
}

export function createSessionProjectionDeletionMethods(input: DeletionDependencies) {
  return {
    delete: (id, options) =>
      Effect.tryPromise({
        try: () => deleteSessionDurably(input, id, false, options ?? {}),
        catch: (cause) => new SessionProjectionRepositoryError({ operation: 'delete', cause }),
      }),
    recoverPendingDeletions: () => recoverPendingDeletions(input),
  } satisfies Pick<SessionProjectionRepositoryShape, 'delete' | 'recoverPendingDeletions'>
}

export async function archiveSessionWorkspace(input: DeletionDependencies, id: SessionId) {
  const session = await input.store.getSessionDetail(id)
  if (!session) return { status: 'ready-for-deletion' } as const
  const workspace = await input.store.getBoundWorkspaceResource(id)
  return input.pruneSessionWorktree(
    {
      sessionId: String(id),
      projectPath: workspace?.projectPath ?? session.projectPath,
      worktreePath:
        workspace?.kind === 'managed-worktree'
          ? workspace.workingPath
          : (session.worktreePath ?? null),
      reason: 'archive',
    },
    {
      listWorktreeRefs: () => input.store.listSessionWorktreeRefs(),
      clearWorktree: (sessionId) => input.store.clearSessionWorktree(SessionId(sessionId)),
    },
  )
}
