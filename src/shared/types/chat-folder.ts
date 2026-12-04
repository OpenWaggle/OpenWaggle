import type { SessionId } from './brand'

/**
 * A deleted Session's Chat folder that stayed where it was instead of moving to the Trash: the
 * Trash refused it, or another Session still works in it (ADR 0075).
 */
export interface KeptChatFolder {
  readonly sessionId: SessionId
  readonly path: string
}

/**
 * The Chat folder a Session owns, which deleting it moves to the Trash (ADR 0075), whether or not
 * the Session still works in it.
 */
export interface OwnedChatFolder {
  readonly path: string
  /** Files in it, in every folder down, up to a limit; null when the folder is gone. */
  readonly fileCount: number | null
  /** The folder holds more files than `fileCount`, where counting stopped. */
  readonly fileCountCapped: boolean
}

/** What deleting a Session, with the Workers under it, left on disk. */
export interface SessionDeletionResult {
  readonly keptChatFolders: readonly KeptChatFolder[]
}
