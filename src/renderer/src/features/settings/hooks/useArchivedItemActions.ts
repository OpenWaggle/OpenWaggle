import {
  type ArchivedItemChanged,
  type ArchivedItemRef,
  archivedItemKey,
} from '@shared/types/archived-items'
import type { SessionId } from '@shared/types/brand'
import { useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import { useComposerStore } from '@/features/composer/state'
import type { DeletedSessionsSubject } from '@/features/sessions/lib'
import { useSessionStore } from '@/features/sessions/state'
import {
  type ArchivedSessionsDeleteRequest,
  useArchivedDeleteSessionsMutation,
  useSetArchivedItemsMutation,
} from '@/queries/archived-sessions'
import { readSessionSavedNotes } from '@/queries/session-saved-notes'
import { api } from '@/shared/lib/ipc'
import { ipcErrorMessage } from '@/shared/lib/ipc-error-message'
import { useUIStore } from '@/shell/ui-store'
import {
  deleteConfirmation,
  deletionProblem,
  itemsLabel,
  restoredMessage,
} from '../lib/archived-item-messages'
import { beginLeavingArchive } from '../state/archived-items-leaving-store'
import { useArchivedDeleteConfirmation } from './useArchivedDeleteConfirmation'
import type { ArchivedItemsList } from './useArchivedItemsList'

/** The reason alone: Electron prefixes a failed call with "Error invoking remote method …". */
function describeError(error: unknown, fallback: string) {
  return ipcErrorMessage(error).trim() || fallback
}

/** The restore's one toast: what came back, with Undo, and why the rest did not. */
function showRestored(message: string, problem: string | null, undo: () => void) {
  useUIStore.getState().showActionToast({
    message: problem === null ? message : `${message}. ${problem}`,
    variant: problem === null ? 'success' : 'error',
    action: { label: 'Undo', onClick: undo },
  })
}

/** What the actions change in the page's selection. */
interface ArchivedSelectionChanges {
  /** Items a restore or delete takes out of the archive leave the selection at the click. */
  readonly forget: (refs: readonly ArchivedItemRef[]) => void
  /** Those the Host did not take out are selected again. */
  readonly reselect: (refs: readonly ArchivedItemRef[]) => void
}

/**
 * Restore, Undo, delete, and open for the Archived items page. Restore offers Undo, which
 * archives the same items again; delete is permanent, so it is confirmed first, once per action
 * (CONTEXT.md). A restore, and a delete once confirmed, take their items off the page and out of
 * the selection and counts at the click; the items the Host did not take out come back, selected
 * again, with the reason. Each action runs on its own, so another can start before it is answered.
 */
export function useArchivedItemActions(
  list: Pick<ArchivedItemsList, 'items' | 'scope'>,
  selection: ArchivedSelectionChanges,
) {
  const navigate = useNavigate()
  const confirmation = useArchivedDeleteConfirmation()
  const loadSessions = useSessionStore((state) => state.loadSessions)
  const setArchived = useSetArchivedItemsMutation()
  const deleteSessions = useArchivedDeleteSessionsMutation()
  const [actionError, setActionError] = useState<string | null>(null)

  /** A refusal is a toast, as everywhere, and stays on the page, where a long one can be read. */
  function fail(problem: string) {
    setActionError(problem)
    useUIStore.getState().showToast(problem, 'error')
  }

  /** Takes the items off the page; the returned function ends that once the list was read again. */
  function leave(refs: readonly ArchivedItemRef[]) {
    const loaded = new Map(list.items.map((item) => [archivedItemKey(item.ref), item] as const))
    selection.forget(refs)
    return beginLeavingArchive(
      refs.map((ref) => ({
        ref,
        item: loaded.get(archivedItemKey(ref)) ?? null,
        scope: list.scope,
      })),
    )
  }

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
          fail(`Could not archive ${itemsLabel(result.failed.length)} again.`)
        }
      })
      .catch((error: unknown) => fail(describeError(error, 'Undo failed.')))
  }

  const restore = (refs: readonly ArchivedItemRef[]) => {
    if (refs.length === 0) return
    setActionError(null)
    const titles = new Map(list.items.map((item) => [archivedItemKey(item.ref), item.title]))
    const endLeaving = leave(refs)
    void setArchived
      .mutateAsync({ archived: false, items: refs.map((ref) => ({ ref })) })
      .then((result) => {
        void loadSessions()
        const changedRefs = result.changed.map((entry) => entry.ref)
        // Skipped items left the archive elsewhere, so they stay off the page.
        const [firstFailure] = result.failed
        const problem = firstFailure
          ? `Could not restore ${itemsLabel(result.failed.length)}: ${firstFailure.message}`
          : null
        selection.reselect(result.failed.map((failure) => failure.ref))
        setActionError(problem)
        if (changedRefs.length === 0) {
          if (problem !== null) fail(problem)
          return
        }
        showRestored(restoredMessage(changedRefs, titles), problem, () =>
          undoRestore(result.changed),
        )
      })
      .catch((error: unknown) => {
        selection.reselect(refs)
        fail(describeError(error, 'Restore failed.'))
      })
      .finally(endLeaving)
  }

  /** Deletes the sessions among `refs` once confirmed. */
  const deleteConfirmed = async (
    sessionRefs: readonly ArchivedItemRef[],
    request: ArchivedSessionsDeleteRequest,
  ) => {
    const endLeaving = leave(sessionRefs)
    try {
      const result = await deleteSessions.mutateAsync(request)
      for (const sessionId of result.deleted) {
        useComposerStore.getState().clearScopedDraftsForSession(String(sessionId))
      }
      selection.reselect(
        result.failed.map((failure) => ({ kind: 'session', sessionId: failure.sessionId })),
      )
      const problem = deletionProblem(result)
      if (problem !== null) fail(problem)
    } catch (error) {
      selection.reselect(sessionRefs)
      fail(describeError(error, 'Failed to permanently delete archived sessions.'))
    } finally {
      endLeaving()
      void loadSessions()
    }
  }

  /** `isChat`: whether the one session deleted is a Chat, which the confirmation names. */
  const remove = async (refs: readonly ArchivedItemRef[], isChat = false) => {
    const sessionRefs = refs.filter((ref) => ref.kind === 'session')
    const sessionIds: SessionId[] = sessionRefs.map((ref) => ref.sessionId)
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
    await deleteConfirmed(sessionRefs, { sessionIds, ...choice })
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
    /** The delete dialog that lists the notes the sessions saved, while it is open. */
    pendingDelete: confirmation.pending,
    actionError,
    dismissError: () => setActionError(null),
  }
}
