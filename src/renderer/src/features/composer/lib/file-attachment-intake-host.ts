import {
  isPlayableVideoAttachment,
  modelAttachmentLimitError,
  modelMaxImagesPerMessage,
  modelSupportsImageInput,
} from '@shared/utils/attachment-limits'
import { registerAttachmentPreviewUrls } from '@/shared/lib/attachment-preview-urls'
import { api } from '@/shared/lib/ipc'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { createRendererLogger } from '@/shared/lib/logger'
import { trackAttachmentPreparation } from '../state/composer-activity-store'
import { discardPreparedAttachments } from '../state/composer-attachment-lifecycle'
import { DRAFT_CHANGED_MESSAGE } from './attachment-refusal-messages'

const logger = createRendererLogger('file-attachment')

/**
 * The chat surface's side of file attachment intake, handed to its lazy chunk on the first drop,
 * paste, or file-picker selection. Passing these values in avoids splitting shared initial-graph
 * modules into extra chat-ready chunks (.agents/memory/performance.md).
 */
export const FILE_ATTACHMENT_INTAKE_HOST = {
  api,
  discardPreparedAttachments,
  draftChangedMessage: DRAFT_CHANGED_MESSAGE,
  ipcFailureMessage,
  isPlayableVideoAttachment,
  logger,
  modelAttachmentLimitError,
  modelMaxImagesPerMessage,
  modelSupportsImageInput,
  registerAttachmentPreviewUrls,
  trackAttachmentPreparation,
}

export type FileAttachmentIntakeHost = typeof FILE_ATTACHMENT_INTAKE_HOST
