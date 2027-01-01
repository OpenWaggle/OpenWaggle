import type { AgentSendPayload } from '@shared/types/agent'
import { MAX_CAPTURED_IMAGE_BYTES } from '../domain/session-resource-image'
import { maxCapturedAttachmentBytes } from './session-resource-capture-attachment-limit'

export const ATTACHMENT_BACKFILL_LIMITS = {
  /** Holds the largest image a pass may copy; a smaller budget would never reach that image. */
  maxBytes: MAX_CAPTURED_IMAGE_BYTES,
  maxCount: 16,
} as const

export interface BackfillAttachmentBudget {
  readonly bytes: number
  readonly count: number
}

type BackfillAttachment = Pick<AgentSendPayload['attachments'][number], 'kind' | 'sizeBytes'>

export function isBackfillableAttachmentSize(attachment: BackfillAttachment) {
  return (
    Number.isSafeInteger(attachment.sizeBytes) &&
    attachment.sizeBytes >= 0 &&
    attachment.sizeBytes <= maxCapturedAttachmentBytes(attachment)
  )
}

export function advanceAttachmentBackfillBudget(
  current: BackfillAttachmentBudget,
  attachment: BackfillAttachment,
) {
  if (
    !isBackfillableAttachmentSize(attachment) ||
    current.count >= ATTACHMENT_BACKFILL_LIMITS.maxCount ||
    current.bytes > ATTACHMENT_BACKFILL_LIMITS.maxBytes - attachment.sizeBytes
  ) {
    return null
  }
  return { bytes: current.bytes + attachment.sizeBytes, count: current.count + 1 }
}
