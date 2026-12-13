import type { ReturnedSessionDrafts, SessionDraftHandover } from '@shared/types/session-pop-out'
import { carryDraftToNewSession, useComposerStore } from '@/features/composer/state'
import { adoptAttachmentPreview } from '@/shared/lib/attachment-preview-urls'
import { api } from '@/shared/lib/ipc'
import { createRendererLogger } from '@/shared/lib/logger'
import {
  knownProjectPath,
  receiveSessionDrafts,
  returnFiledHere,
  showIfVisible,
  withReturn,
} from './session-draft-handover'
import { isEmpty } from './session-draft-places'

const logger = createRendererLogger('session-pop-out-drafts')

/**
 * A Session deleted elsewhere while popped out: its drafts go to New session (decision 20), the
 * return recorded in the update that carries them.
 */
function carryRemovedSessionDrafts(handover: SessionDraftHandover, returnId: number | undefined) {
  for (const preview of handover.previews) {
    adoptAttachmentPreview(preview.attachmentId, preview.bytes, preview.mimeType)
  }
  const drafts = handover.drafts.filter((draft) => !isEmpty(draft))
  if (drafts.length === 0) {
    useComposerStore.setState((state) => ({
      filedReturnIds: withReturn(state.filedReturnIds, returnId),
    }))
    return
  }
  const { contextKey, draft } = carryDraftToNewSession(
    {
      input: drafts
        .map((each) => each.input.trim())
        .filter(Boolean)
        .join('\n\n'),
      attachments: drafts.flatMap((each) => each.attachments),
      wagglePreset: drafts.find((each) => each.wagglePreset !== null)?.wagglePreset ?? null,
    },
    returnId,
  )
  showIfVisible(contextKey, draft)
}

/** One return: under its Session, or to New session when the Session was deleted elsewhere. */
function fileReturn(each: ReturnedSessionDrafts, projectPath: string | null | undefined) {
  if (!each.sessionRemoved) {
    receiveSessionDrafts(each.sessionId, each.handover, projectPath, each.returnId)
    return
  }
  if (returnFiledHere(each.returnId)) return
  carryRemovedSessionDrafts(each.handover, each.returnId)
}

/**
 * Files the drafts closed pop-outs gave back. A Session this window does not know yet, as before a
 * cold start's catalog loads, is looked up first, so its drafts go under the project it is in now,
 * not the one the pop-out filed them under before a "Move to project…". Answers the ones it filed,
 * for the main process to let go, and the ones it could not, to try again, of which `textFiled`
 * failed past their text: a Pop out of their Session must not be given that text again.
 */
export async function fileReturnedSessionDrafts(returned: readonly ReturnedSessionDrafts[]) {
  const unknown = returned
    .map((each) => each.sessionId)
    .filter((sessionId) => knownProjectPath(sessionId) === undefined)
  const found =
    unknown.length === 0
      ? []
      : await api.listSessionsByIds(unknown).catch((error: unknown) => {
          logger.warn('Could not look up the Sessions of returned drafts', {
            error: String(error),
          })
          return []
        })
  const projects = new Map(found.map((session) => [session.id, session.projectPath]))
  const filed: ReturnedSessionDrafts[] = []
  const unfiled: ReturnedSessionDrafts[] = []
  for (const each of returned) {
    try {
      fileReturn(each, projects.get(each.sessionId))
      filed.push(each)
    } catch (error) {
      logger.warn('Could not file the drafts a pop-out gave back', {
        sessionId: each.sessionId,
        error: String(error),
      })
      unfiled.push(each)
    }
  }
  return { filed, unfiled, textFiled: unfiled.filter((each) => returnFiledHere(each.returnId)) }
}
