import type { AgentSendPayload, AttachmentRecord, HydratedAttachment } from '../types/agent'

type PromptAttachment = Pick<AttachmentRecord, 'name' | 'extractedText'> &
  Pick<HydratedAttachment, 'copiedPath'>

function buildAttachmentPromptText(attachment: PromptAttachment) {
  const extracted = attachment.extractedText.trim()
  return [
    `[Attachment: ${attachment.name}]`,
    // The agent works on the Session/Chat copy, never the original (ADR 0076 amendment).
    ...(attachment.copiedPath ? [`Copied to: ${attachment.copiedPath}`] : []),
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
