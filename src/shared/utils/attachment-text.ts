import { ATTACHMENT } from '@shared/constants/resource-limits'

export const ATTACHMENT_TRUNCATED_MARKER = '\n...[truncated]'

/**
 * An attachment's text as a client may hold it: trimmed, and cut with a truncation marker so it
 * fits `ATTACHMENT.MAX_EXTRACTED_TEXT_CHARS`, the bound every prepared-attachment schema enforces.
 */
export function boundedAttachmentText(text: string) {
  const trimmed = text.trim()
  if (trimmed.length <= ATTACHMENT.MAX_EXTRACTED_TEXT_CHARS) return trimmed
  return `${trimmed.slice(0, ATTACHMENT.MAX_EXTRACTED_TEXT_CHARS - ATTACHMENT_TRUNCATED_MARKER.length)}${ATTACHMENT_TRUNCATED_MARKER}`
}

/** Whether persisted attachment text was cut to `ATTACHMENT.MAX_EXTRACTED_TEXT_CHARS`. */
export function isTruncatedAttachmentText(text: string) {
  return text.endsWith(ATTACHMENT_TRUNCATED_MARKER)
}
