import type { SessionId } from '@shared/types/brand'
import { searchForgetsSentence } from '@/features/sessions/lib'
import { readSessionSavedNotes } from '@/queries/session-saved-notes'
import { api } from '@/shared/lib/ipc'
import type { SessionDeleteDialogKind } from './SessionDeleteDialog'

/**
 * The native confirmation Delete asks for: a Queen's or parent's names the Workers it takes along,
 * and every one says the agent no longer finds the Session in searches (#622 decision 20).
 */
function sessionDeleteConfirmation(directWorkerCount: number) {
  const searches = searchForgetsSentence('session')
  return directWorkerCount > 0
    ? {
        title: 'Delete this session and its Workers?',
        detail: `Every Worker under this session is deleted with it. This cannot be undone. ${searches}`,
      }
    : { title: 'Delete this session?', detail: `This cannot be undone. ${searches}` }
}

/**
 * Which dialog a Session that is not a Chat gets: the app's own when it owns a Chat folder (ADR
 * 0076), which the Host answers by ownership, or saved notes the person may delete with it (#622),
 * else the native confirmation. A failed folder read counts as none; the notes read never fails.
 */
async function sessionDeleteDialogKind(sessionId: SessionId) {
  const [folder, notes] = await Promise.all([
    api.getChatFolderContents(sessionId).catch(() => null),
    readSessionSavedNotes([sessionId]),
  ])
  if (folder !== null) return 'moved-to-project' as const
  return notes.length > 0 ? ('session' as const) : null
}

/** Resolves whether deletion opens an in-app dialog or prompts natively and executes if confirmed. */
export async function confirmSidebarSessionDelete(input: {
  readonly sessionId: SessionId
  readonly directWorkerCount: number
  readonly onOpenDialog: (kind: SessionDeleteDialogKind) => void
  readonly onDelete: (sessionId: SessionId) => void
}) {
  const kind = await sessionDeleteDialogKind(input.sessionId)
  if (kind !== null) {
    input.onOpenDialog(kind)
    return
  }
  const confirmation = sessionDeleteConfirmation(input.directWorkerCount)
  if (await api.showConfirm(confirmation.title, confirmation.detail)) {
    input.onDelete(input.sessionId)
  }
}
