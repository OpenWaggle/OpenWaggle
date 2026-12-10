import { ATTACHMENT, BYTES_PER_KIBIBYTE } from '@shared/constants/resource-limits'

const TEXT_ATTACHMENT_MAX_SIZE_MB =
  ATTACHMENT.MAX_SIZE_BYTES / (BYTES_PER_KIBIBYTE * BYTES_PER_KIBIBYTE)

/**
 * Refuses a long paste larger than a text attachment may be. The window checks it before the text
 * is sent, so a large paste never fills the Session Host's inbound budget, and the Host again.
 */
export function assertPromptTextSize(text: string) {
  if (Buffer.byteLength(text, 'utf8') <= ATTACHMENT.MAX_SIZE_BYTES) return
  throw new Error(`Generated attachment exceeds ${String(TEXT_ATTACHMENT_MAX_SIZE_MB)} MB.`)
}
