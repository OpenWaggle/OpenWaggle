import { ATTACHMENT } from '@shared/constants/resource-limits'
import type { AgentSendPayload } from '@shared/types/agent'
import { MAX_CAPTURED_IMAGE_BYTES } from '../domain/session-resource-image'

/**
 * The largest attachment a Session keeps its own copy of. An image may be as large as the viewer
 * reads and shows; every other kind keeps the document limit.
 */
export function maxCapturedAttachmentBytes(
  attachment: Pick<AgentSendPayload['attachments'][number], 'kind'>,
) {
  return attachment.kind === 'image' ? MAX_CAPTURED_IMAGE_BYTES : ATTACHMENT.MAX_SIZE_BYTES
}
