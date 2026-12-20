import {
  type ArchivedItem,
  type ArchivedItemChanged,
  type ArchivedItemRef,
  archivedItemKey,
} from '@shared/types/archived-items'
import type { SessionId } from '@shared/types/brand'
import type { OwnedChatFolder } from '@shared/types/chat-folder'
import { useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import { useComposerStore } from '@/features/composer/state'
import {
  chatFolderFate,
  type DeletedSessionsSubject,
  keptChatFoldersNotice,
  keptWorktreesNotice,
  movedChatFolderFate,
  savedNotesKeptNotice,
  searchForgetsSentence,
} from '@/features/sessions/lib'
import { useSessionStore } from '@/features/sessions/state'
import {
  type ArchivedSessionsDeletion,
  useArchivedDeleteSessionsMutation,
  useSetArchivedItemsMutation,
} from '@/queries/archived-sessions'
import { readSessionSavedNotes } from '@/queries/session-saved-notes'
import { api } from '@/shared/lib/ipc'
import { ipcErrorMessage } from '@/shared/lib/ipc-error-message'
import { useUIStore } from '@/shell/ui-store'
import { useArchivedDeleteConfirmation } from './useArchivedDeleteConfirmation'

/** The reason alone: Electron prefixes a failed call with "Error invoking remote method …". */
function describeError(error: unknown, fallback: string) {
  return ipcErrorMessage(error).trim() || fallback
}

function itemsLabel(count: number) {
  return count === 1 ? '1 item' : `${count.toLocaleString()} items`
}

function sessionsLabel(count: number) {
  return count === 1 ? '1 session' : `${count.toLocaleString()} sessions`
}

function branchesLabel(count: number) {
  return count === 1 ? '1 branch' : `${count.toLocaleString()} branches`
}

/** What a restore toast names: the one item's title, or how many items. */
function restoredMessage(changed: readonly ArchivedItemRef[], titles: ReadonlyMap<string, string>) {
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

function deleteConfirmation(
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
function deletionProblem(result: ArchivedSessionsDeletion) {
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

/**
 * Restore, Undo, delete, and open for Settings > Archived items. Restore offers Undo, which
 * archives the same items again; delete is permanent, so it is confirmed first, once per action
 * (CONTEXT.md). `onRemoved` hears which items left the archive.
 */
export function useArchivedItemActions(onRemoved: (refs: readonly ArchivedItemRef[]) => void) {
  const navigate = useNavigate()
  const confirmation = useArchivedDeleteConfirmation()
  const loadSessions = useSessionStore((state) => state.loadSessions)
  const setArchived = useSetArchivedItemsMutation()
  const deleteSessions = useArchivedDeleteSessionsMutation()
  const [actionError, setActionError] = useState<string | null>(null)

  /** Archives again exactly what the restore brought back, at the Archive time each one had. */
  const undoRestore = (restored: readonly ArchivedItemChanged[]) => {
    setActionError(null)
    void setArchived
      .mutateAsync({
        archived: true,
        items: restored.map((entry) =>
          entry.archivedAt === null
            ? { ref: entry.ref }
            : { ref: entry.ref, archivedAt: entry.archivedAt },
        ),
      })
      .then((result) => {
        void loadSessions()
        if (result.failed.length > 0) {
          setActionError(`Could not archive ${itemsLabel(result.failed.length)} again.`)
        }
      })
      .catch((error: unknown) => setActionError(describeError(error, 'Undo failed.')))
  }

  const restore = (items: readonly Pick<ArchivedItem, 'ref' | 'title'>[]) => {
    if (items.length === 0) return
    setActionError(null)
    const titles = new Map(items.map((item) => [archivedItemKey(item.ref), item.title] as const))
    void setArchived
      .mutateAsync({ archived: false, items: items.map((item) => ({ ref: item.ref })) })
      .then((result) => {
        void loadSessions()
        const changedRefs = result.changed.map((entry) => entry.ref)
        // Skipped items left the archive elsewhere; drop them from the selection too.
        onRemoved([...changedRefs, ...result.skipped])
        if (changedRefs.length > 0) {
          useUIStore.getState().showActionToast({
            message: restoredMessage(changedRefs, titles),
            variant: 'success',
            action: { label: 'Undo', onClick: () => undoRestore(result.changed) },
          })
        }
        const [firstFailure] = result.failed
        if (firstFailure) {
          setActionError(
            `Could not restore ${itemsLabel(result.failed.length)}: ${firstFailure.message}`,
          )
        }
      })
      .catch((error: unknown) => setActionError(describeError(error, 'Restore failed.')))
  }

  /** `isChat`: whether the one session deleted is a Chat, which the confirmation names. */
  const remove = async (refs: readonly ArchivedItemRef[], isChat = false) => {
    const sessionIds: SessionId[] = refs.flatMap((ref) =>
      ref.kind === 'session' ? [ref.sessionId] : [],
    )
    const [only] = sessionIds
    if (only === undefined) return
    setActionError(null)
    // One session names its own Chat folder, several count theirs; a read that fails leaves it out.
    const single = sessionIds.length === 1
    const [folder, ownedCount, notes] = await Promise.all([
      single ? api.getChatFolderContents(only).catch(() => null) : null,
      single ? 0 : api.countOwnedChatFolders(sessionIds).catch(() => 0),
      readSessionSavedNotes(sessionIds),
    ])
    let subject: DeletedSessionsSubject = 'several'
    if (single) subject = isChat ? 'chat' : 'session'
    const question = deleteConfirmation(
      sessionIds.length,
      refs.length - sessionIds.length,
      { folder, isChat, ownedCount },
      subject,
    )
    const choice = await confirmation.ask(question, notes, subject).catch((error: unknown) => {
      setActionError(describeError(error, 'Failed to open delete confirmation.'))
      return null
    })
    if (!choice) return
    try {
      const result = await deleteSessions.mutateAsync({ sessionIds, ...choice })
      for (const sessionId of result.deleted) {
        useComposerStore.getState().clearScopedDraftsForSession(String(sessionId))
      }
      onRemoved(
        [...result.deleted, ...result.skipped, ...result.missing].map((sessionId) => ({
          kind: 'session',
          sessionId,
        })),
      )
      setActionError(deletionProblem(result))
    } catch (error) {
      setActionError(describeError(error, 'Failed to permanently delete archived sessions.'))
    } finally {
      void loadSessions()
    }
  }

  /**
   * Opens the session with its archived notice; opening never restores it. A branch opens the
   * session it belongs to, where the branch stays hidden until it is restored.
   */
  const open = (ref: ArchivedItemRef) => {
    void navigate({ to: '/sessions/$sessionId', params: { sessionId: String(ref.sessionId) } })
  }

  return {
    restore,
    remove,
    open,
    pending: setArchived.isPending || deleteSessions.isPending,
    /** The delete dialog that lists the notes the sessions saved, while it is open. */
    pendingDelete: confirmation.pending,
    actionError,
    dismissError: () => setActionError(null),
  }
}
