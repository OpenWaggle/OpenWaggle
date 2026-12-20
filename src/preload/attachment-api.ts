import {
  invoke,
  on,
  prepareSelectedAttachments,
  prepareSelectedChatAttachments,
} from './electron-transport'

// The attachment and voice methods, kept beside api.ts for its line budget. Pasting a screenshot arrives
// here as bytes (ADR 0064), so `prepareImageAttachment` is the path a pathless image takes.
// Line comments: the preload build keeps JSDoc, and the preload runs before every page.
export const attachmentApi = {
  prepareAttachments: prepareSelectedAttachments,
  prepareChatAttachments: prepareSelectedChatAttachments,
  prepareAttachmentFromText: invoke('attachments:prepare-from-text'),
  prepareImageAttachment: invoke('attachments:prepare-image-from-bytes'),
  onPrepareAttachmentFromTextProgress: on('attachments:prepare-from-text-progress'),
  transcribeVoiceLocal: invoke('voice:transcribe-local'),
  getSystemVoiceLanguage: invoke('voice:get-system-language'),
  getVoiceModelStatus: invoke('voice:get-model-status'),
  prepareVoiceModel: invoke('voice:prepare-model'),
  onVoiceModelStatus: on('voice:model-status-changed'),
}
