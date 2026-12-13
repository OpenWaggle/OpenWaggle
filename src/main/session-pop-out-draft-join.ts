import { Schema } from '@shared/schema'
import { sessionDraftHandoverSchema } from '@shared/schemas/session-pop-out'
import type { SessionDraft, SessionDraftHandover } from '@shared/types/session-pop-out'

/** Where in its Session a draft was written, and the project it was filed under. */
function placeOf(draft: SessionDraft) {
  return JSON.stringify([draft.position, draft.projectPath])
}

function joinedText(first: string, second: string) {
  if (!first || !second) return first || second
  return `${first}\n\n${second}`
}

/**
 * The drafts the main window gives up, joined with drafts that came back from an earlier pop-out
 * that it has not filed, the way it would have filed them (`receiveSessionDrafts`, `joinDrafts`):
 * at one place its own text first, then the returned. Its Follow-up edit and draft branch, if it
 * has them, are the ones kept.
 */
export function joinedWithReturned(given: SessionDraftHandover, back: SessionDraftHandover) {
  const backByPlace = new Map(back.drafts.map((draft) => [placeOf(draft), draft]))
  const drafts = given.drafts.map((held) => {
    const returned = backByPlace.get(placeOf(held))
    if (returned === undefined) return held
    backByPlace.delete(placeOf(held))
    const attachments = [...held.attachments, ...returned.attachments]
    const joined: SessionDraft = {
      ...held,
      input: joinedText(held.input, returned.input),
      attachments: [...new Map(attachments.map((each) => [each.id, each])).values()],
      wagglePreset: returned.wagglePreset ?? held.wagglePreset,
    }
    return joined
  })
  const followUpEdit = given.followUpEdit ?? back.followUpEdit
  const draftBranchSourceNodeId = given.draftBranchSourceNodeId ?? back.draftBranchSourceNodeId
  const handover: SessionDraftHandover = {
    drafts: [...drafts, ...backByPlace.values()],
    editedPending: given.editedPending || back.editedPending,
    ...(followUpEdit === undefined ? {} : { followUpEdit }),
    previews: given.previews,
    ...(draftBranchSourceNodeId === undefined ? {} : { draftBranchSourceNodeId }),
  }
  return handover
}

/**
 * Whether a joined handover is one a window may send: each field within its own bound and the
 * drafts within their limits together (`sessionDraftHandoverSchema`), as the pop-out's page reads
 * them and syncs them back.
 */
export const isSendableHandover = Schema.is(sessionDraftHandoverSchema)
