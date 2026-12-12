import {
  previewsWithinLimit,
  sessionDraftHandoverOverLimit,
} from '@shared/session-draft-handover-limits'
import type { SessionId } from '@shared/types/brand'
import type {
  SessionDraft,
  SessionDraftHandover,
  SessionDraftPreview,
} from '@shared/types/session-pop-out'
import { useSessionStore } from '@/features/sessions/state'
import {
  adoptAttachmentPreview,
  attachmentPreviewImage,
  releaseAttachmentPreviewUrls,
} from '@/shared/lib/attachment-preview-urls'
import { type SessionDraftPlace, setEditorDraft } from '@/features/composer/lib'
import {
  type ComposerScopedDraft,
  draftHeldAt,
  forgetAbandonedHold,
  joinDrafts,
  markAttachmentsSubmitted,
  markHoldAbandoned,
  retainHostReferencedAttachments,
  useComposerStore,
  useQueuedMessageEditStore,
} from '@/features/composer/state'
import {
  crossingDrafts,
  draftBranchOf,
  followUpEditOf,
  isEmpty,
  keyOf,
  openHandedOverDraftBranch,
  placeOf,
  visibleDraft,
} from './session-draft-places'

/**
 * Loaded only when drafts cross, so neither window's first load carries it. A Session's unsent
 * drafts crossing to another window (`docs/specs/session-pop-out.md`): every draft the composer
 * store holds for the Session, the one being edited included, any Follow-up edit open in them, and
 * the bytes behind their image previews. Drafts cross for a Session, not for a key: each is filed
 * under the key the receiving window builds for its place.
 */

/** Reads the Session's drafts, committing Lexical's batched edits first. */
function collect(sessionId: SessionId) {
  useComposerStore.getState().lexicalEditor?.read(() => undefined)
  const state = useComposerStore.getState()
  const keys = Object.keys(state.scopedDrafts).filter((key) => placeOf(key, sessionId) !== null)
  const active = state.activeDraftContextKey
  const activeKey = active !== null && placeOf(active, sessionId) !== null ? active : null
  const entries = new Map(keys.map((key) => [key, state.scopedDrafts[key]]))
  if (activeKey !== null) entries.set(activeKey, visibleDraft(state, sessionId))
  const drafts: SessionDraft[] = []
  for (const [key, draft] of crossingDrafts(sessionId, entries)) {
    const place = placeOf(key, sessionId)
    if (!draft || place === null || isEmpty(draft)) continue
    drafts.push({
      ...place,
      input: draft.input,
      attachments: [...draft.attachments],
      wagglePreset: draft.wagglePreset ?? null,
    })
  }
  const attachments = drafts.flatMap((draft) => draft.attachments)
  const followUpEdit = followUpEditOf(sessionId, attachments)
  const handover: SessionDraftHandover = {
    drafts,
    editedPending: state.editedPendingDrafts[keyOf(sessionId, PENDING)] === true,
    ...(followUpEdit === null ? {} : { followUpEdit }),
    previews: [],
    ...draftBranchOf(sessionId),
  }
  return { handover, keys, activeKey, attachments }
}

const PENDING: SessionDraftPlace = { position: 'pending', projectPath: null }

/** What the Session's drafts are now, left in place: the pop-out's sync as they change. */
export function snapshotSessionDrafts(sessionId: SessionId) {
  return collect(sessionId).handover
}

/**
 * Gives the Session's drafts up to another window, in one store update: the attachments are
 * marked first, so clearing their drafts discards none of them on the Host, and the draft being
 * edited goes with the rest, so a composer still showing the Session has nothing left to save
 * back. An open Follow-up edit is forgotten here without releasing its hold, which the other window
 * adopts. Returns what was given up and the draft key that was visible.
 */
export function handOverSessionDrafts(sessionId: SessionId) {
  const { handover, keys, activeKey, attachments } = collect(sessionId)
  markAttachmentsSubmitted(attachments)
  const pendingKey = keyOf(sessionId, PENDING)
  useComposerStore.setState((state) => {
    const scopedDrafts = { ...state.scopedDrafts }
    for (const key of keys) delete scopedDrafts[key]
    const editedPendingDrafts = { ...state.editedPendingDrafts }
    delete editedPendingDrafts[pendingKey]
    return {
      scopedDrafts,
      editedPendingDrafts,
      ...(activeKey === null
        ? {}
        : {
            activeDraftContextKey: null,
            input: '',
            cursorIndex: 0,
            attachments: [],
            selectedWagglePreset: null,
            attachmentError: null,
          }),
    }
  })
  // This window's composer must not take the hold up again as an orphan while it moves.
  if (handover.followUpEdit) markHoldAbandoned(handover.followUpEdit.holdId)
  // An edit still beginning has no hold to hand over yet: dropped here, its begin lets the hold go
  // as the Host answers, instead of opening it in this window.
  const edits = useQueuedMessageEditStore.getState()
  if (handover.followUpEdit || edits.edits[String(sessionId)]?.phase === 'beginning') {
    edits.setEdit(String(sessionId), null)
  }
  return { handover, activeKey }
}

/**
 * The bytes behind the drafts' image previews that `alreadySent` does not name, as many as one
 * handover carries (`SESSION_DRAFT_HANDOVER_LIMITS`): an image past them crosses without its
 * preview. A window that gave its drafts up then lets its own previews go (`releaseGivenPreviews`).
 */
export async function sessionDraftPreviews(
  handover: SessionDraftHandover,
  alreadySent: ReadonlySet<string> = new Set(),
) {
  const images = handover.drafts
    .flatMap((draft) => draft.attachments)
    .filter((attachment) => attachment.kind === 'image' && !alreadySent.has(attachment.id))
  const previews = await Promise.all(
    images.map(async (attachment) => {
      const image = attachmentPreviewImage(attachment.id)
      if (image === null) return null
      const preview: SessionDraftPreview = {
        attachmentId: attachment.id,
        mimeType: image.type || attachment.mimeType,
        bytes: new Uint8Array(await image.arrayBuffer()),
      }
      return preview
    }),
  )
  return previewsWithinLimit(previews.filter((preview) => preview !== null))
}

/** Whether the drafts this window gives up are past a handover's bounds together, on their own. */
export const isPastHandoverBounds = (handover: SessionDraftHandover) =>
  sessionDraftHandoverOverLimit(handover) !== null

export function releaseGivenPreviews(handover: SessionDraftHandover) {
  releaseAttachmentPreviewUrls(handover.drafts.flatMap((draft) => draft.attachments))
}

/**
 * The project this window knows the Session in, as its composer builds the Session's draft keys:
 * from the Session's workspace, else the catalog. `undefined` when it does not know the Session.
 */
export function knownProjectPath(sessionId: SessionId) {
  const { activeWorkspace, sessions } = useSessionStore.getState()
  if (activeWorkspace?.tree.session.id === sessionId) {
    return activeWorkspace.tree.session.projectPath ?? null
  }
  return sessions.find((session) => session.id === sessionId)?.projectPath
}

/** Shows `draft` in the composer when its key is the one the composer shows now. */
export function showIfVisible(contextKey: string, draft: ComposerScopedDraft) {
  const state = useComposerStore.getState()
  if (state.activeDraftContextKey !== contextKey) return
  state.setInput(draft.input)
  state.replaceAttachments(draft.attachments)
  state.setSelectedWagglePreset(draft.wagglePreset ?? null)
  if (state.lexicalEditor) {
    setEditorDraft(state.lexicalEditor, draft.input, draft.wagglePreset ?? null)
  }
}

/**
 * Takes a Session's drafts from another window: each is filed under the key this window builds,
 * in the project this window knows the Session in, so a Session moved to another project while it
 * was away keeps its drafts. Filed where the user typed since, it is joined to that. Image previews
 * are made again here. An open Follow-up edit waits for the composer to adopt its hold
 * (`useAdoptHeldQueuedMessageEdit`); until then the composer shows the edit, not a draft it could
 * send.
 */
/**
 * Whether this window filed the return's text already: a return filed again, after a filing that
 * failed past its text or a naming that failed, does not join its text twice.
 */
export function returnFiledHere(returnId: number) {
  return useComposerStore.getState().filedReturnIds.includes(returnId)
}

export function withReturn(filedReturnIds: readonly number[], returnId: number | undefined) {
  return returnId === undefined ? filedReturnIds : [...filedReturnIds, returnId]
}

export function receiveSessionDrafts(
  sessionId: SessionId,
  handover: SessionDraftHandover,
  lookedUpProjectPath?: string | null,
  /** The return these drafts came back in: its text is filed once. */
  returnId?: number,
) {
  for (const preview of handover.previews) {
    adoptAttachmentPreview(preview.attachmentId, preview.bytes, preview.mimeType)
  }
  openHandedOverDraftBranch(sessionId, handover)
  const shown = knownProjectPath(sessionId)
  const known = shown === undefined ? lookedUpProjectPath : shown
  const projectOf = (draft: Pick<SessionDraft, 'projectPath'>) =>
    known === undefined ? draft.projectPath : known
  const filed = handover.drafts.map((draft) => {
    const key = keyOf(sessionId, { position: draft.position, projectPath: projectOf(draft) })
    const scoped: ComposerScopedDraft = {
      input: draft.input,
      attachments: draft.attachments,
      wagglePreset: draft.wagglePreset,
    }
    const held = draftHeldAt(key)
    return [key, held === null || isEmpty(held) ? scoped : joinDrafts(held, scoped)] as const
  })
  const pendingKey = keyOf(sessionId, PENDING)
  if (returnId === undefined || !returnFiledHere(returnId)) {
    useComposerStore.setState((state) => ({
      scopedDrafts: { ...state.scopedDrafts, ...Object.fromEntries(filed) },
      editedPendingDrafts: handover.editedPending
        ? { ...state.editedPendingDrafts, [pendingKey]: true }
        : state.editedPendingDrafts,
      filedReturnIds: withReturn(state.filedReturnIds, returnId),
    }))
    for (const [key, draft] of filed) showIfVisible(key, draft)
  }
  const edit = handover.followUpEdit
  if (edit === undefined) return
  retainHostReferencedAttachments(edit.hostReferencedAttachmentIds.map((id) => ({ id })))
  forgetAbandonedHold(edit.holdId)
  useQueuedMessageEditStore.getState().setEdit(String(sessionId), {
    phase: 'beginning',
    followUpId: edit.followUpId,
    contextKey: keyOf(sessionId, {
      position: edit.position,
      projectPath: projectOf(
        handover.drafts.find((draft) => draft.position === edit.position) ?? { projectPath: null },
      ),
    }),
    adoptHoldId: edit.holdId,
  })
}

/**
 * Takes back drafts this window gave up when the other window could not take them (the pop-out
 * did not open), and shows the draft that was visible again.
 */
export function restoreSessionDrafts(
  sessionId: SessionId,
  handover: SessionDraftHandover,
  activeKey: string | null,
) {
  receiveSessionDrafts(sessionId, handover)
  if (activeKey === null) return
  const draft = useComposerStore.getState().switchScopedDraftContext(activeKey)
  const editor = useComposerStore.getState().lexicalEditor
  if (editor) setEditorDraft(editor, draft.input, draft.wagglePreset ?? null)
}
