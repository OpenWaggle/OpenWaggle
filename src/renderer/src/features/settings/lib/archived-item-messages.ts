import { type ArchivedItemRef, archivedItemKey } from '@shared/types/archived-items'
import type { OwnedChatFolder } from '@shared/types/chat-folder'
import {
  chatFolderFate,
  type DeletedSessionsSubject,
  keptChatFoldersNotice,
  keptWorktreesNotice,
  movedChatFolderFate,
  savedNotesKeptNotice,
  searchForgetsSentence,
} from '@/features/sessions/lib'
import type { ArchivedSessionsDeletion } from '@/queries/archived-sessions'

export function itemsLabel(count: number) {
  return count === 1 ? '1 item' : `${count.toLocaleString()} items`
}

function sessionsLabel(count: number) {
  return count === 1 ? '1 session' : `${count.toLocaleString()} sessions`
}

function branchesLabel(count: number) {
  return count === 1 ? '1 branch' : `${count.toLocaleString()} branches`
}

/** What a restore toast names: the one item's title, or how many items. */
export function restoredMessage(
  changed: readonly ArchivedItemRef[],
  titles: ReadonlyMap<string, string>,
) {
  const [only] = changed
  const title = changed.length === 1 && only ? titles.get(archivedItemKey(only)) : undefined
  return title ? `Restored “${title}”` : `Restored ${itemsLabel(changed.length)}`
}

/**
 * The Chat folders deleting several sessions moves to the Trash. A Chat owns one, and so does a
 * Session moved out of Chats, so the sentence names neither kind (ADR 0076).
 */
function ownedChatFoldersLabel(count: number) {
  return count === 1
    ? ' 1 chat folder moves to the Trash with them.'
    : ` ${count.toLocaleString()} chat folders move to the Trash with them.`
}

/**
 * What a delete does beyond the sessions, for the confirmation. One Chat names its folder and
 * files, as does one Session moved out of Chats, which still owns its folder; several say how
 * many Chat folders they own (ADR 0076).
 */
interface DeletedChatFolders {
  /** The Chat folder of the one session deleted, or null when it owns none. */
  readonly folder: OwnedChatFolder | null
  /** For one session, whether it is a Chat. */
  readonly isChat: boolean
  /** For several sessions, how many of them own a Chat folder. */
  readonly ownedCount: number
}

/** The one session's Chat folder: a Chat's own, or the one a Session moved to a project owns. */
function oneChatFolder(chats: DeletedChatFolders) {
  if (!chats.folder) return null
  return chats.isChat
    ? { subject: 'this chat', fate: chatFolderFate(chats.folder) }
    : { subject: 'this session', fate: movedChatFolderFate(chats.folder) }
}

export function deleteConfirmation(
  sessionCount: number,
  skippedBranches: number,
  chats: DeletedChatFolders,
  subject: DeletedSessionsSubject,
) {
  const chatFolder = sessionCount === 1 ? oneChatFolder(chats) : null
  const deleted =
    sessionCount === 1
      ? (chatFolder?.subject ?? 'this session')
      : `these ${sessionsLabel(sessionCount)}`
  const folders = chatFolder
    ? ` ${chatFolder.fate}`
    : sessionCount > 1 && chats.ownedCount > 0
      ? ownedChatFoldersLabel(chats.ownedCount)
      : ''
  // The Trash gives a folder back, so a delete that names one does not say it cannot be undone.
  const undone = folders ? '' : ' This cannot be undone.'
  const branches =
    skippedBranches > 0
      ? ` The ${branchesLabel(skippedBranches)} in the selection ${skippedBranches === 1 ? 'stays' : 'stay'} archived: branches can only be restored.`
      : ''
  return {
    message:
      sessionCount === 1
        ? 'Delete permanently?'
        : `Delete ${sessionsLabel(sessionCount)} permanently?`,
    // Deleting a Queen deletes the archived Workers under her, selected or not (#563).
    detail: `This permanently deletes ${deleted} and the archived Workers under ${sessionCount === 1 ? 'it' : 'them'}.${folders}${undone} ${searchForgetsSentence(subject)}${branches}`,
  }
}

/** What the user should hear after a delete: every reason some sessions remain, or nothing. */
export function deletionProblem(result: ArchivedSessionsDeletion) {
  const [firstFailure] = result.failed
  const [firstCleanup] = result.cleanupFailed
  const parts = [
    firstFailure
      ? `Could not delete ${sessionsLabel(result.failed.length)}: ${firstFailure.message}`
      : null,
    result.skipped.length > 0
      ? `Kept ${sessionsLabel(result.skipped.length)} that left the archive before deleting.`
      : null,
    firstCleanup
      ? `Deleted, but could not clean up the local layout of ${sessionsLabel(result.cleanupFailed.length)}: ${firstCleanup.message}`
      : null,
    keptChatFoldersNotice(result.keptChatFolders),
    keptWorktreesNotice(result.keptWorktrees ?? []),
    result.savedNotes?.failure
      ? savedNotesKeptNotice(result.savedNotes.failure, result.deleted.length)
      : null,
  ].filter((part) => part !== null)
  return parts.length === 0 ? null : parts.join(' ')
}
