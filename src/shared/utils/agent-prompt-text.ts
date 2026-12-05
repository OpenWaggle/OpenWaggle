import type { AgentSendPayload, AttachmentRecord, HydratedAttachment } from '../types/agent'

type PromptAttachment = Pick<AttachmentRecord, 'name' | 'extractedText'> &
  Pick<HydratedAttachment, 'chatFolderCopyPath'>

function buildAttachmentPromptText(attachment: PromptAttachment) {
  const extracted = attachment.extractedText.trim()
  return [
    `[Attachment: ${attachment.name}]`,
    // In a Chat the agent works on the copy, never the original (ADR 0076).
    ...(attachment.chatFolderCopyPath ? [`Copied to: ${attachment.chatFolderCopyPath}`] : []),
    ...(extracted ? [extracted] : []),
  ].join('\n')
}

/** Canonical text block sent to an agent before any model-specific binary image blocks. */
export function buildAgentPromptText(
  payload: Pick<AgentSendPayload, 'text'> & { readonly attachments: readonly PromptAttachment[] },
) {
  const parts = payload.text.trim() ? [payload.text.trim()] : []
  return [...parts, ...payload.attachments.map(buildAttachmentPromptText)].join('\n\n').trim()
}
