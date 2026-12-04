import type { SessionId } from '@shared/types/brand'
import { Context, type Effect } from 'effect'

/** The Chat folder a Session works in or owns, and which files the user attached into it. */
export interface SessionChatFolder {
  readonly path: string
  /** The Session is bound to the folder; false when it only owns it, after a move to a project. */
  readonly workingHere: boolean
  /** The names the copies of attached files got in the folder (ADR 0075). */
  readonly attachedFileNames: readonly string[]
}

export interface ChatFolderFilesRepositoryShape {
  /**
   * The Chat folder `sessionId` works in, or else the one it owns, or null when it has neither: a
   * Worker shares its Queen's folder without owning it, and a Chat moved to a project still owns
   * its folder (ADR 0075).
   */
  readonly findForSession: (sessionId: SessionId) => Effect.Effect<SessionChatFolder | null, Error>
}

export class ChatFolderFilesRepository extends Context.Service<
  ChatFolderFilesRepository,
  ChatFolderFilesRepositoryShape
>()('@openwaggle/ChatFolderFilesRepository') {}
