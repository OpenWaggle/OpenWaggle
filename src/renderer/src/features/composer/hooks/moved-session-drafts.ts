import type { SessionId } from '@shared/types/brand'
import { sessionDraftContextKey, sessionDraftPlace } from '../lib/composer-draft-context'
import { useComposerStore } from '../state/composer-store'
import {
  queuedMessageEditStashKey,
  useQueuedMessageEditStore,
} from '../state/queued-message-edit-store'

/** The project a key of `sessionId` names, when it names one; `undefined` for any other key. */
function projectOf(contextKey: string, sessionId: SessionId) {
  const place = sessionDraftPlace(
    contextKey,
    sessionId,
    queuedMessageEditStashKey(String(sessionId)),
  )
  if (place === null || place.position === 'pending' || place.position === 'stash') return undefined
  return place
}

/**
 * A Follow-up edit open in a moved draft follows it, so the composer stays in edit mode there.
 */
function moveFollowUpEdit(sessionId: SessionId, moved: ReadonlyMap<string, string>) {
  const edits = useQueuedMessageEditStore.getState()
  const edit = edits.edits[String(sessionId)]
  const contextKey = edit === undefined ? undefined : moved.get(edit.contextKey)
  if (edit === undefined || contextKey === undefined) return
  edits.setEdit(String(sessionId), { ...edit, contextKey })
}

/**
 * The composer's key changed only in its project: the shown Session moved to another project
 * ("Move to project…"), and every one of its draft keys names the project it was in. Moves its
 * drafts to the new project's keys, so the composer shows what was written and a Session pop-out
 * gives back one draft per place, not the old one beside a new one. A draft already under a new key
 * stays, and the old one beside it is left where it was. Returns whether the shown draft moved, in
 * which case the composer keeps showing it under `nextKey`.
 */
export function carryDraftsToMovedProject(
  sessionId: SessionId | null,
  previousKey: string | null,
  nextKey: string,
) {
  if (sessionId === null || previousKey === null) return false
  const from = projectOf(previousKey, sessionId)
  const to = projectOf(nextKey, sessionId)
  if (from === undefined || to === undefined || from.projectPath === to.projectPath) return false
  const stashKey = queuedMessageEditStashKey(String(sessionId))
  const store = useComposerStore.getState()
  const scopedDrafts = { ...store.scopedDrafts }
  const moved = new Map<string, string>()
  for (const [key, draft] of Object.entries(store.scopedDrafts)) {
    const place = projectOf(key, sessionId)
    if (place?.projectPath !== from.projectPath) continue
    const target = sessionDraftContextKey(
      sessionId,
      { ...place, projectPath: to.projectPath },
      stashKey,
    )
    if (scopedDrafts[target] !== undefined) continue
    scopedDrafts[target] = draft
    delete scopedDrafts[key]
    moved.set(key, target)
  }
  // The shown draft is the store's input; it moves when nothing waits under its new key.
  const showsMoved = from.position === to.position && store.scopedDrafts[nextKey] === undefined
  if (showsMoved) {
    delete scopedDrafts[nextKey]
    moved.set(previousKey, nextKey)
  }
  useComposerStore.setState({
    scopedDrafts,
    ...(showsMoved ? { activeDraftContextKey: nextKey } : {}),
  })
  moveFollowUpEdit(sessionId, moved)
  return showsMoved
}
