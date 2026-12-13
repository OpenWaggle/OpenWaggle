import type { PreparedAttachment } from '@shared/types/agent'
import { type SessionId, SessionNodeId } from '@shared/types/brand'
import type { SessionDraftFollowUpEdit, SessionDraftHandover } from '@shared/types/session-pop-out'
import { customBranchSummaryDraft } from '@/features/chat/state'
import { useSessionStore } from '@/features/sessions/state'
import { isPopOutWindow } from '@/shared/lib/window-role'
import {
  type SessionDraftPlace,
  sessionDraftContextKey,
  sessionDraftPlace,
} from '@/features/composer/lib'
import {
  type ComposerScopedDraft,
  type ComposerState,
  isHostReferencedAttachment,
  isOpenQueuedMessageEdit,
  queuedMessageEditStashKey,
  useQueuedMessageEditStore,
} from '@/features/composer/state'

/**
 * Where a Session's drafts sit in the composer store, for the draft handover
 * (`session-draft-handover.ts`), which alone imports this, so it loads in the same chunk.
 */

export function placeOf(contextKey: string, sessionId: SessionId) {
  return sessionDraftPlace(contextKey, sessionId, queuedMessageEditStashKey(String(sessionId)))
}

export function keyOf(sessionId: SessionId, place: SessionDraftPlace) {
  return sessionDraftContextKey(sessionId, place, queuedMessageEditStashKey(String(sessionId)))
}

/**
 * The draft being edited, as the composer would save it: while a custom branch summary is written
 * the composer holds its instructions, and the message is set aside (`customBranchSummaryDraft`).
 */
export function visibleDraft(state: ComposerState, sessionId: SessionId) {
  const draft: ComposerScopedDraft = {
    input: customBranchSummaryDraft(sessionId) ?? state.input,
    attachments: state.attachments,
    wagglePreset: state.selectedWagglePreset,
  }
  return draft
}

export function isEmpty(draft: ComposerScopedDraft) {
  return !draft.input.trim() && draft.attachments.length === 0 && !draft.wagglePreset
}

/** A Follow-up edit this window is saving or cancelling, which ends here whatever happens next. */
function settlingEdit(sessionId: SessionId) {
  const edit = useQueuedMessageEditStore.getState().edits[String(sessionId)]
  return edit?.phase === 'saving' || edit?.phase === 'cancelling' ? edit : null
}

/**
 * The Session's drafts by key, as they cross. An edit being saved or cancelled does not cross: it
 * finishes in this window, where the other window's adoption would fail and its saved text would
 * come back as a draft. Its place gets the draft the edit set aside, which this window would show
 * again once it ends.
 */
export function crossingDrafts(
  sessionId: SessionId,
  entries: Map<string, ComposerScopedDraft | undefined>,
) {
  const edit = settlingEdit(sessionId)
  if (edit === null) return entries
  const stashKey = queuedMessageEditStashKey(String(sessionId))
  entries.set(edit.contextKey, entries.get(stashKey))
  entries.delete(stashKey)
  return entries
}

/** The open (or handed-over, not yet adopted) Follow-up edit in the Session's drafts. */
export function followUpEditOf(sessionId: SessionId, attachments: readonly PreparedAttachment[]) {
  const edit = useQueuedMessageEditStore.getState().edits[String(sessionId)] ?? null
  if (edit === null || settlingEdit(sessionId) !== null) return null
  const holdId = isOpenQueuedMessageEdit(edit) ? edit.based.holdId : edit.adoptHoldId
  const place = placeOf(edit.contextKey, sessionId)
  if (holdId === undefined || place === null) return null
  const followUpEdit: SessionDraftFollowUpEdit = {
    followUpId: edit.followUpId,
    holdId,
    position: place.position,
    hostReferencedAttachmentIds: attachments
      .filter(isHostReferencedAttachment)
      .map((attachment) => attachment.id),
  }
  return followUpEdit
}

/**
 * The draft branch this window is on in the Session ("Branch from message"), for the handover: a
 * composer builds a `draft:<id>` key only while its window has that draft branch.
 */
export function draftBranchOf(sessionId: SessionId) {
  const draftBranch = useSessionStore.getState().draftBranch
  return draftBranch?.sessionId === sessionId
    ? { draftBranchSourceNodeId: String(draftBranch.sourceNodeId) }
    : {}
}

/**
 * A pop-out opens on the draft branch the main window was on, before its composer mounts. The main
 * window opens the draft branch a Return names once it has opened the Session
 * (`useMainWindowNavigationRequests`): set while it shows something else, its route would drop it.
 */
export function openHandedOverDraftBranch(sessionId: SessionId, handover: SessionDraftHandover) {
  const sourceNodeId = handover.draftBranchSourceNodeId
  if (sourceNodeId === undefined || !isPopOutWindow()) return
  useSessionStore
    .getState()
    .setDraftBranch({ sessionId, sourceNodeId: SessionNodeId(sourceNodeId) })
}
