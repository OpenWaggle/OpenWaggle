import type { OpenWaggleApi } from '@shared/types/openwaggle-api'

/** Attachment and voice methods the preload bridge exposes (`attachment-api.ts`). */
export const PRELOAD_ATTACHMENT_METHODS: readonly (keyof OpenWaggleApi)[] = [
  'prepareAttachments',
  'prepareChatAttachments',
  'prepareAttachmentFromText',
  'prepareImageAttachment',
  'onPrepareAttachmentFromTextProgress',
  'transcribeVoiceLocal',
  'getSystemVoiceLanguage',
  'getVoiceModelStatus',
  'prepareVoiceModel',
  'onVoiceModelStatus',
]
