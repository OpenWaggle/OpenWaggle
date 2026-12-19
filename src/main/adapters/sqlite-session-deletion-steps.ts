import { SessionId } from '@shared/types/brand'
import type { KeptWorktree } from '@shared/types/chat-folder'
import { createLogger } from '../logger'
import type { SessionTranscriptLocation } from '../ports/session-transcript-files'
import type { pruneSessionWorktree } from '../services/git/session-worktree-prune'
import type {
  abandonSessionDeletion,
  clearSessionWorktree,
  commitSessionDeletion,
  forgetUnboundPendingWorktrees,
  getBoundWorkspaceResource,
  getSessionDeletion,
  getSessionDetail,
  listPendingSessionDeletions,
  listSessionWorktreeRefs,
  markSessionDeletionExternalCleanupComplete,
  markSessionPiFileCleanupComplete,
  prepareSessionCheckpointRefCleanup,
  prepareSessionDeletion,
  prepareSessionPiFileCleanup,
  recordSessionDeletionKeptWorktree,
} from '../store/session-details'
import { removeSessionFiles } from '../store/session-details/file-deletion'
import type {
  SessionDeletionPhase,
  SessionDeletionRecord,
} from '../store/session-details/session-deletion-journal'
import type { UnusedHandoffSeed } from '../store/session-details/session-row-deletion'
import type { CheckpointRefSnapshot } from './git/turn-checkpoint-refs'
import type { removeGitWorktree } from './git/worktree'
import type { ChatFolderDisposalDependencies } from './sqlite-session-chat-folder-disposal'

/**
 * The steps of a durable Session deletion that need no journal phase of their own: what the
 * deletion depends on, its transcript files, its worktree prune, and what a failed recovery logs.
 */

const logger = createLogger('sqlite-session-projection/deletion')

export interface SessionDeletionStore extends Pick<
  ChatFolderDisposalDependencies['store'],
  'forgetChatFolderWorkspace' | 'readDeletedSessionChatFolder'
> {
  readonly abandonSessionDeletion: typeof abandonSessionDeletion
  readonly clearSessionWorktree: typeof clearSessionWorktree
  readonly commitSessionDeletion: typeof commitSessionDeletion
  readonly forgetUnboundPendingWorktrees: typeof forgetUnboundPendingWorktrees
  readonly getBoundWorkspaceResource: typeof getBoundWorkspaceResource
  readonly getSessionDeletion: typeof getSessionDeletion
  readonly getSessionDetail: typeof getSessionDetail
  readonly listPendingSessionDeletions: typeof listPendingSessionDeletions
  readonly listSessionWorktreeRefs: typeof listSessionWorktreeRefs
  readonly markSessionDeletionExternalCleanupComplete: typeof markSessionDeletionExternalCleanupComplete
  readonly markSessionPiFileCleanupComplete: typeof markSessionPiFileCleanupComplete
  readonly prepareSessionDeletion: typeof prepareSessionDeletion
  readonly prepareSessionCheckpointRefCleanup: typeof prepareSessionCheckpointRefCleanup
  readonly prepareSessionPiFileCleanup: typeof prepareSessionPiFileCleanup
  readonly recordSessionDeletionKeptWorktree: typeof recordSessionDeletionKeptWorktree
}

export interface DeletionDependencies {
  readonly removeWorktree?: (
    projectPath: string,
    payload: Parameters<typeof removeGitWorktree>[1],
    recovering: boolean,
  ) => ReturnType<typeof removeGitWorktree>
  /**
   * Forgets a managed worktree's Workspace and keeps its folder, for a Session whose project folder
   * no longer exists; false when the Host refuses.
   */
  readonly forgetWorktree?: (
    projectPath: string,
    worktreePath: string,
    recovering: boolean,
  ) => Promise<boolean>
  /** Holds a worktree that startup recovery kept, for the next window to announce. */
  readonly holdKeptWorktreeNotice?: (kept: KeptWorktree) => void
  readonly store: SessionDeletionStore
  /** Releases the snapshots that deleted planned worktrees were to start from. Never rejects. */
  readonly releaseHandoffSeeds: (seeds: readonly UnusedHandoffSeed[]) => Promise<void>
  readonly pruneSessionWorktree: typeof pruneSessionWorktree
  readonly deleteCheckpointRefs: (
    projectPath: string,
    sessionId: string,
    beforeDelete?: (refs: readonly CheckpointRefSnapshot[]) => Promise<void>,
  ) => Promise<readonly CheckpointRefSnapshot[]>
  readonly restoreCheckpointRefs: (
    projectPath: string,
    refs: readonly CheckpointRefSnapshot[],
  ) => Promise<void>
  readonly listTranscriptFiles: (location: SessionTranscriptLocation) => Promise<readonly string[]>
  readonly trashChatFolder: ChatFolderDisposalDependencies['trashChatFolder']
}

type DeletableSession = NonNullable<Awaited<ReturnType<SessionDeletionStore['getSessionDetail']>>>

/**
 * The transcript file the deletion journal records for a Session.
 *
 * A Session that never recorded a file can still have a transcript: its first run writes one
 * that is recorded only once the run's snapshot is saved, and the runtime rediscovers it by the
 * Session's transcript id. The journal outlives the Session row, so it records that file instead:
 * its name carries the transcript id that Pi file cleanup needs to find every copy after the row
 * is gone.
 */
export async function journaledTranscriptFile(
  input: DeletionDependencies,
  session: DeletableSession,
) {
  if (session.piSessionFile || !session.piSessionId) return session.piSessionFile ?? null
  const files = await input.listTranscriptFiles({
    transcriptId: session.piSessionId,
    transcriptFile: null,
    projectPath: session.projectPath,
    worktreePath: session.worktreePath ?? null,
  })
  return files[0] ?? null
}

/**
 * Removes every other file of the deleted Session's transcript. The runtime would reopen any of
 * them as the Session's transcript, and listing them again from the journal makes the removal
 * safe to repeat when recovery resumes an interrupted cleanup.
 *
 * A Pi file the cleanup keeps (no staged path: a discovered Pi session's, ADR 0051) is the user's
 * history in the program that made it, and so is every file with its Pi session id, the kept file
 * included, so none is removed.
 */
export async function removeTranscriptCopies(
  input: DeletionDependencies,
  cleanup: SessionDeletionRecord,
) {
  if (!cleanup.piSessionFile || cleanup.stagedPiSessionFile === null) return
  const copies = await input.listTranscriptFiles({
    transcriptFile: cleanup.piSessionFile,
    projectPath: cleanup.projectPath,
    worktreePath: cleanup.worktreePath,
  })
  await removeSessionFiles(copies)
}

export async function pruneWorktreeForSession(
  input: DeletionDependencies,
  deletion: SessionDeletionRecord,
  id: SessionId,
  reason: 'delete' | 'archive',
  allowMissingWorktree = false,
  validateOnly = false,
  recovering = false,
) {
  return input.pruneSessionWorktree(
    {
      sessionId: String(id),
      projectPath: deletion.worktreeProjectPath ?? deletion.projectPath,
      worktreePath: deletion.worktreePath,
      reason,
      allowMissingWorktree,
      allowMissingWorkspaceReference: allowMissingWorktree,
      validateOnly,
    },
    {
      ...(input.removeWorktree
        ? {
            removeWorktree: (
              projectPath: string,
              payload: Parameters<typeof removeGitWorktree>[1],
            ) =>
              input.removeWorktree
                ? input.removeWorktree(projectPath, payload, recovering)
                : Promise.reject(new Error('Worktree removal service disappeared.')),
          }
        : {}),
      ...(input.forgetWorktree
        ? {
            forgetWorktree: (projectPath: string, worktreePath: string) =>
              input.forgetWorktree
                ? input.forgetWorktree(projectPath, worktreePath, recovering)
                : Promise.reject(new Error('Worktree removal service disappeared.')),
          }
        : {}),
      listWorktreeRefs: () => input.store.listSessionWorktreeRefs(),
      clearWorktree: (sessionId) => input.store.clearSessionWorktree(SessionId(sessionId)),
      recordKeptWorktree: (worktreePath) =>
        input.store.recordSessionDeletionKeptWorktree(id, worktreePath),
    },
  )
}

/**
 * The journal phase a failed recovery stopped at. Recovery journals a Session it still has as
 * `prepared`, and a failure while `prepared` drops the journal, so no journal means `prepared`.
 */
async function phaseAfterFailure(input: DeletionDependencies, id: SessionId) {
  try {
    const phase: SessionDeletionPhase =
      (await input.store.getSessionDeletion(id))?.phase ?? 'prepared'
    return { phase }
  } catch (error) {
    return { phase: 'unreadable' as const, journalError: String(error) }
  }
}

/**
 * Says what a failed recovery left, with the journal phase it stopped at. Once the durable delete
 * committed (any phase after `prepared`), the Session's row is gone and only cleanup is pending.
 */
export async function logRecoveryFailure(
  input: DeletionDependencies,
  id: SessionId,
  error: unknown,
) {
  const stopped = await phaseAfterFailure(input, id)
  const data = { error: String(error), sessionId: String(id), ...stopped }
  if (stopped.phase === 'prepared') {
    logger.error('Pending Session deletion recovery failed; Session remains visible.', data)
    return
  }
  if (stopped.phase === 'unreadable') {
    logger.error(
      'Pending Session deletion recovery failed, and its journal could not be read.',
      data,
    )
    return
  }
  logger.error(
    'Pending Session deletion cleanup failed; the Session is already deleted, and its cleanup is tried again at the next start.',
    data,
  )
}
