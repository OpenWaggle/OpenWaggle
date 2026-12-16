import { ATTACHMENT } from '@shared/constants/resource-limits'
import { api } from '@/shared/lib/ipc'
import {
  preparingAttachmentsIn,
  trackAttachmentPreparation,
  useComposerActivityStore,
} from '../state/composer-activity-store'
import { discardPreparedAttachments } from '../state/composer-attachment-lifecycle'
import { useComposerStore } from '../state/composer-store'
import { captureComposerFocusReturn } from './composer-focus-return'

export interface ContextAttachment {
  /** The attachment's text: what the model reads after its `[Attachment: …]` line. */
  readonly text: string
  /** The chip's label and the prompt file's name: a Markdown file name. */
  readonly name: string
  /** What the user is attaching, for the refusal messages: `terminal context`, `the quote`. */
  readonly subject: string
}

/**
 * Adds generated context (a terminal selection, a Transcript quote) to the visible draft as a
 * removable chip. Refuses when the draft is full, and when the user switched drafts while the
 * Host prepared it, so the context never lands in a draft it was not meant for. The draft shows it
 * as preparing until the Host answers, and the caret goes back to the composer once it is added.
 */
export async function appendContextAttachmentToComposer(attachment: ContextAttachment) {
  const composer = useComposerStore.getState()
  // Files still being prepared for this draft hold their slots too.
  const preparing = preparingAttachmentsIn(
    useComposerActivityStore.getState().preparing,
    composer.activeDraftContextKey,
  )
  if (composer.attachments.length + preparing.length >= ATTACHMENT.MAX_COUNT) {
    throw new Error(
      `Remove an attachment before adding ${attachment.subject} (maximum ${String(ATTACHMENT.MAX_COUNT)}).`,
    )
  }
  const draftContextKey = composer.activeDraftContextKey
  const returnFocus = captureComposerFocusReturn()
  const prepared = await trackAttachmentPreparation(
    api.prepareAttachmentFromText(attachment.text, crypto.randomUUID(), attachment.name),
    [attachment.name],
  )
  const currentComposer = useComposerStore.getState()
  if (currentComposer.activeDraftContextKey !== draftContextKey) {
    // Never added, so the Host's copy stops counting against its quota.
    discardPreparedAttachments([prepared])
    throw new Error(`The active draft changed before ${attachment.subject} was attached.`)
  }
  currentComposer.addAttachments([prepared])
  returnFocus()
  return prepared
}
