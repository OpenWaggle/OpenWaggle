/**
 * Single lazy chunk for on-demand user-message rich previews: the collapsible Tree+Source JSON
 * part/card and the non-image attachment preview modal. Neither runs on an ordinary text prompt,
 * so the chat surface loads them on first use and passes shared primitives through
 * `USER_MESSAGE_PREVIEW_HOST`.
 */
export { AttachmentPreviewModal } from './AttachmentPreviewModal'
export { UserMessageJsonPart } from './UserMessageJsonPart'
