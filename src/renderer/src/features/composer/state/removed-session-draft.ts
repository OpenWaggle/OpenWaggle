import type { SessionId } from '@shared/types/brand'
import { usePreferencesStore } from '@/features/settings/state'
import {
  buildComposerDraftContextKey,
  buildPendingSessionDraftContextKey,
} from '../lib/composer-draft-context'
import { useComposerStore } from './composer-store'
import type { ComposerScopedDraft } from './composer-store-types'

function ownedBySession(contextKey: string | null, sessionId: SessionId) {
  if (!contextKey) return false
  return (
    contextKey.includes(`:session:${String(sessionId)}:`) ||
    contextKey === buildPendingSessionDraftContextKey(sessionId)
  )
}

/**
 * `second` after `first`, whatever they say: a return is filed once by its id, not by its text
 * (`fileReturnedSessionDrafts`).
 */
function joined(first: string, second: string) {
  if (!first || !second) return first || second
  return `${first}\n\n${second}`
}

/** Sessions the user is deleting, as removing their project does: their drafts go with them. */
const forgoneSessions = new Set<string>()

/**
 * The draft of a Session the user is deleting is not carried once the Host reports it gone.
 * Returns what forgets that: for a deletion that failed, as the Session stays and so does its
 * draft, and once the deletion is done, so no id is kept for it.
 */
export function forgoRemovedSessionDraft(sessionId: SessionId) {
  forgoneSessions.add(String(sessionId))
  return () => {
    forgoneSessions.delete(String(sessionId))
  }
}

/**
 * The Host removed the open Session, as one whose Pi file was deleted: the view goes to New
 * session, and the draft written in it goes along, so text a refused send gave back is not lost.
 * Joined to a New session draft already there, in the project that is open.
 */
export function carryRemovedSessionDraft(
  sessionId: SessionId,
  /** The text written in it, when the composer shows something else, as summary instructions. */
  draftText?: string,
) {
  if (forgoneSessions.delete(String(sessionId))) return
  const store = useComposerStore.getState()
  if (!ownedBySession(store.activeDraftContextKey, sessionId)) return
  const input = draftText ?? store.input
  if (!input.trim() && store.attachments.length === 0) return
  carryDraftToNewSession({
    input,
    attachments: store.attachments,
    wagglePreset: store.selectedWagglePreset,
  })
}

/**
 * Joins `draft` to the New session draft in the project that is open, and returns where it went
 * and what is there now. A Session pop-out's drafts come this way when their Session was deleted
 * elsewhere while popped out (`docs/specs/session-pop-out.md`, decision 20).
 */
export function carryDraftToNewSession(
  draft: ComposerScopedDraft,
  /**
   * The pop-out return the draft came back in, recorded in the same update, so a retry after a
   * later failure does not carry the text again.
   */
  returnId?: number,
) {
  const projectPath = usePreferencesStore.getState().settings.projectPath
  const target = buildComposerDraftContextKey({ projectPath, sessionId: null })
  const carried = joinDrafts(draftHeldAt(target), draft)
  useComposerStore.setState((state) => ({
    scopedDrafts: { ...state.scopedDrafts, [target]: carried },
    filedReturnIds:
      returnId === undefined ? state.filedReturnIds : [...state.filedReturnIds, returnId],
  }))
  return { contextKey: target, draft: carried }
}

/**
 * What a draft key holds now: the text the composer shows when it shows that key, else the copy
 * kept for it. The kept copy of the key on screen is from when the composer last left it, so
 * joining to it would drop what is being typed.
 */
export function draftHeldAt(contextKey: string) {
  const store = useComposerStore.getState()
  if (store.activeDraftContextKey !== contextKey) return store.getScopedDraft(contextKey) ?? null
  const shown: ComposerScopedDraft = {
    input: store.input,
    attachments: store.attachments,
    wagglePreset: store.selectedWagglePreset,
  }
  return shown
}

/** `draft` after `existing`: the texts one after the other, each attachment once. */
export function joinDrafts(existing: ComposerScopedDraft | null, draft: ComposerScopedDraft) {
  const attachments = [...(existing?.attachments ?? []), ...draft.attachments]
  const together: ComposerScopedDraft = {
    input: joined(existing?.input ?? '', draft.input),
    attachments: [
      ...new Map(attachments.map((attachment) => [attachment.id, attachment])).values(),
    ],
    wagglePreset: draft.wagglePreset ?? existing?.wagglePreset ?? null,
  }
  return together
}
