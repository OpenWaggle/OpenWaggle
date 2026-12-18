import type { SessionId } from './brand'
import type { SavedNotesDeletion } from './memory'

/**
 * A deleted Session's Chat folder that stayed where it was instead of moving to the Trash: the
 * Trash refused it, or another Session still works in it (ADR 0076).
 */
export interface KeptChatFolder {
  readonly sessionId: SessionId
  readonly path: string
}

/**
 * A deleted Session's managed worktree that stayed on disk because its project folder no longer
 * exists (#634): Git cannot check it without its repository, so OpenWaggle forgot its Workspace
 * and left the folder for the person to delete (ADR 0010).
 */
export interface KeptWorktree {
  readonly sessionId: SessionId
  readonly path: string
}

/**
 * The worktrees startup recovery kept that one window claimed to name (#634). They stay held
 * until the window acknowledges `claimId`, or go back to the other windows when it does not in
 * time. `claimId` is null when there was nothing to claim.
 */
export interface KeptWorktreeClaim {
  readonly claimId: string | null
  readonly kept: readonly KeptWorktree[]
}

/**
 * The Chat folder a Session owns, which deleting it moves to the Trash (ADR 0076), whether or not
 * the Session still works in it.
 */
export interface OwnedChatFolder {
  readonly path: string
  /** Files in it, in every folder down, up to a limit; null when the folder is gone. */
  readonly fileCount: number | null
  /** The folder holds more files than `fileCount`, where counting stopped. */
  readonly fileCountCapped: boolean
}

/**
 * The files in the Chat folder a Session works in or owns, for the header's Files button (ADR
 * 0076). Each file is named by its `/`-separated path inside the folder.
 */
export interface ChatFolderFiles {
  readonly path: string
  /**
   * The Session works in the folder: a Chat, or a Worker sharing its Queen's. False for a Chat
   * moved to a project, which still owns its folder.
   */
  readonly workingHere: boolean
  /** The copies of files the user attached that are still in the folder. */
  readonly addedByYou: readonly string[]
  /** The other files in the folder, as far as the listing goes. */
  readonly madeHere: readonly string[]
  /** Files in the folder, in every folder down, up to a limit. */
  readonly fileCount: number
  /**
   * Counting stopped before the end of the folder: at the file limit, so it holds more files than
   * `fileCount`, or at a limit on folders or entries read, so it may.
   */
  readonly fileCountCapped: boolean
}

/** What deleting a Session, with the Workers under it, left on disk. */
export interface SessionDeletionResult {
  readonly keptChatFolders: readonly KeptChatFolder[]
  /** Worktrees left on disk because their project folder no longer exists; absent when none. */
  readonly keptWorktrees?: readonly KeptWorktree[]
  /** What happened to the notes the Session saved, when the person asked to delete them (#622). */
  readonly savedNotes?: SavedNotesDeletion
}
