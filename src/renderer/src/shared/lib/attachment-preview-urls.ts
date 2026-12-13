import type { UIMessage } from '@shared/types/chat-ui'
import type { PreparedSelectedAttachment } from '@shared/types/openwaggle-api'

const previewUrls = new Map<string, string>()
/**
 * The image behind each preview URL. A preview URL works only in the window that made it, so a
 * draft moving to a Session pop-out or back carries these bytes, and the other window makes its
 * own URL (`docs/specs/session-pop-out.md`).
 */
const previewImages = new Map<string, Blob>()

function keepPreview(attachmentId: string, image: Blob) {
  previewImages.set(attachmentId, image)
  previewUrls.set(attachmentId, URL.createObjectURL(image))
}

export function registerAttachmentPreviewUrls(
  prepared: readonly PreparedSelectedAttachment[],
  files: readonly File[],
) {
  for (const { attachment, fileIndex } of prepared) {
    const file = files[fileIndex]
    if (attachment.kind !== 'image' || !file) continue
    keepPreview(attachment.id, file)
  }
}

export function takeAttachmentPreviewUrl(attachmentId: string) {
  const url = previewUrls.get(attachmentId)
  if (url) previewUrls.delete(attachmentId)
  previewImages.delete(attachmentId)
  return url
}

export function releaseAttachmentPreviewUrls(attachments: readonly { readonly id: string }[]) {
  for (const attachment of attachments) {
    previewImages.delete(attachment.id)
    const url = previewUrls.get(attachment.id)
    if (!url) continue
    previewUrls.delete(attachment.id)
    URL.revokeObjectURL(url)
  }
}

/** The image behind an attachment's preview, to hand to another window. */
export function attachmentPreviewImage(attachmentId: string) {
  return previewImages.get(attachmentId) ?? null
}

/** Makes this window's preview of an image another window handed over. */
export function adoptAttachmentPreview(attachmentId: string, bytes: Uint8Array, mimeType: string) {
  if (previewUrls.has(attachmentId)) return
  keepPreview(attachmentId, new Blob([new Uint8Array(bytes)], { type: mimeType }))
}

/**
 * Preview URLs a message released. The optimistic message keeps its image part after the URL is
 * revoked, and a Session shown again before the Host's images load would draw it once more.
 */
const releasedMessagePreviewUrls = new Set<string>()

export function releaseMessageImagePreviewUrls(message: Pick<UIMessage, 'parts'>) {
  for (const part of message.parts) {
    if (part.type === 'image' && part.source.value.startsWith('blob:')) {
      releasedMessagePreviewUrls.add(part.source.value)
      URL.revokeObjectURL(part.source.value)
    }
  }
}

export function isMessagePreviewUrlReleased(url: string) {
  return releasedMessagePreviewUrls.has(url)
}
