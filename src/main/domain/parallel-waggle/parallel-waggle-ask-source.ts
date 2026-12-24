/**
 * What Ask other models needs to know about the Session it starts from (v1.1, decisions 4 to 7):
 * where it works, its model, the message to ask about and the code as it was before that message.
 * `refuseAskSource` is decision 6: who may start a group from a Session. Pure: the adapter reads
 * the facts and the group service acts on the answer.
 */
import type { SessionId, SupportedModelId } from '@shared/types/brand'
import type { ThinkingLevel } from '@shared/types/settings'

/** The Session's message the group is asked about. */
export interface ParallelWaggleAskMessage {
  readonly nodeId: string
  readonly text: string
  /** The message carries files, which another Attempt cannot be sent again. */
  readonly hasAttachments: boolean
}

export interface ParallelWaggleAskSource {
  readonly sessionId: SessionId
  readonly title: string
  /** The project folder; null for a Chat. */
  readonly projectPath: string | null
  /** Where the Session works: its own worktree, the project's folder, or a Chat folder. */
  readonly workspace: 'worktree' | 'local' | 'chat-folder'
  readonly model: SupportedModelId | null
  readonly thinkingLevel: ThinkingLevel | null
  readonly archived: boolean
  /** A Hive Worker of another Session. */
  readonly worker: boolean
  /** A Run is in progress, or a Hive Worker the Session spawned is still running. */
  readonly runActive: boolean
  /** The message to ask about: the one named, else the latest of the person; null when none. */
  readonly message: ParallelWaggleAskMessage | null
  /** The message was named, but it is not a message of the person in the Session's branch. */
  readonly messageMissing: boolean
  /**
   * The commit of the Session's worktree as the turn before the message left it (its Turn
   * checkpoint, ADR 0011); null before the first turn, or when no checkpoint holds one.
   */
  readonly checkpointCommit: string | null
}

export interface ParallelWaggleAskRefusal {
  readonly code: 'source-not-eligible' | 'message-not-found' | 'message-not-resendable'
  readonly message: string
}

function refused(code: ParallelWaggleAskRefusal['code'], message: string) {
  return { code, message }
}

/**
 * Whether a member row holds the Session, whatever its membership or its group's status: `active`
 * in a group that runs, `history` when it was kept, detached or archived, or its group ended. A
 * Session belongs to at most one group, so a row of either kind keeps it from starting another.
 */
export type ParallelWaggleSessionHolding = 'active' | 'history' | null

/** The refusal Ask other models earns for a source Session, or null when it may go on. */
export function refuseAskSource(
  source: ParallelWaggleAskSource,
  holding: ParallelWaggleSessionHolding,
) {
  const ineligible = (message: string) => refused('source-not-eligible', message)
  if (source.worker) {
    return ineligible('A Hive Worker cannot start a Parallel Waggle. Use Add model on its Hive.')
  }
  if (source.archived) return ineligible('That Session is archived.')
  if (holding === 'active') {
    return ineligible('That Session is already in a Parallel Waggle. Use Add model on its group.')
  }
  if (holding === 'history') {
    return ineligible(
      'That Session was in a Parallel Waggle, and stays in its history. Fork it to ask other models.',
    )
  }
  if (source.runActive) return ineligible('Wait for the current run to finish.')
  if (source.messageMissing) {
    return refused('message-not-found', 'That is not a message of yours in the Session.')
  }
  if (source.message === null) {
    return refused('message-not-found', 'The Session has no message of yours to ask about.')
  }
  if (source.message.hasAttachments) {
    return refused(
      'message-not-resendable',
      'That message carries files, which another model cannot be sent yet.',
    )
  }
  return null
}
