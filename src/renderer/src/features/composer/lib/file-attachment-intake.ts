import type { PreparedAttachment } from '@shared/types/agent'
import {
  isPlayableVideoAttachment,
  type ModelAttachmentCapabilities,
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

export const MAX_ATTACHMENTS = 5
export const PASTED_IMAGE_NAME = 'pasted-image.png'
export const CAPACITY_MESSAGE = `A message can include up to ${String(MAX_ATTACHMENTS)} attachments.`
const ATTACHMENT_FAILED_MESSAGE = 'Failed to prepare attachments.'
const NOTHING_ATTACHABLE_MESSAGE =
  'Nothing here could be attached: only files on disk and images can be.'
const IMAGE_EXTENSION_PATTERN = /\.(?:bmp|gif|heic|heif|jpe?g|png|svg|webp)$/iu

function isStandaloneImageFile(file: File) {
  return file.type.startsWith('image/') || IMAGE_EXTENSION_PATTERN.test(file.name)
}

export function preflightImageFileRefusal(
  model: ModelAttachmentCapabilities | undefined,
  existingAttachments: readonly PreparedAttachment[],
  incomingFiles: readonly File[],
) {
  if (!model) return null
  const incomingImageCount = incomingFiles.filter(isStandaloneImageFile).length
  if (incomingImageCount === 0) return null
  if (!modelSupportsImageInput(model)) {
    return `${model.name} does not support image attachments.`
  }
  const existingImageCount = existingAttachments.filter((item) => item.kind === 'image').length
  const maxImages = modelMaxImagesPerMessage(model)
  if (maxImages !== undefined && existingImageCount + incomingImageCount > maxImages) {
    return `${model.name} accepts at most ${String(maxImages)} image${maxImages === 1 ? '' : 's'} per message.`
  }
  return null
}

/**
 * Tells the person why an attachment was refused: the Host's reason without Electron's transport
 * prefix, as a toast always and in the composer when the draft that took the paste is still the
 * one shown. A refusal is never dropped silently, even after the person moved to another draft.
 */
export function reportAttachmentError(
  err: unknown,
  setAttachmentError: (error: string | null) => void,
  onToast: ((message: string) => void) | undefined,
  isCurrentDraft: () => boolean = () => true,
) {
  const message = ipcFailureMessage(err, ATTACHMENT_FAILED_MESSAGE)
  logger.warn('Failed to prepare selected file attachments', { error: message })
  if (isCurrentDraft()) setAttachmentError(message)
  onToast?.(message)
}

/** A refusal the composer decides itself, before anything is sent. */
export function reportRefusal(
  message: string,
  setAttachmentError: (error: string | null) => void,
  onToast: ((message: string) => void) | undefined,
) {
  setAttachmentError(message)
  onToast?.(message)
}

/** A composer with no project is a Chat's; both Chats and project Sessions accept any file type. */
function prepareSelectedFiles(projectPath: string | null, files: readonly File[]) {
  return projectPath === null
    ? api.prepareChatAttachments(files)
    : api.prepareAttachments(projectPath, files)
}

/** What attached, and what was refused for its type or for the attachment limit. */
function attachedMessage(attached: number, skipped: number, overCapacity: number) {
  const parts = [`Attached ${String(attached)} file${attached === 1 ? '' : 's'}.`]
  if (skipped > 0) {
    parts.push(`${String(skipped)} could not be attached: only files on disk and images can be.`)
  }
  if (overCapacity > 0) parts.push(CAPACITY_MESSAGE)
  return parts.join(' ')
}

interface PreparedFileResult {
  readonly attachment: PreparedAttachment
  readonly fileIndex: number
}

async function prepareVideoKeyframeAttachments(input: {
  readonly prepared: readonly PreparedFileResult[]
  readonly files: readonly File[]
  readonly existingAttachments: readonly PreparedAttachment[]
  readonly usedSlotsBeforeBatch: number
  readonly selectedModelCapabilities: ModelAttachmentCapabilities | undefined
}) {
  const { selectedModelCapabilities } = input
  if (!modelSupportsImageInput(selectedModelCapabilities)) return []

  const playableVideos = input.prepared.filter(
    ({ attachment, fileIndex }) =>
      attachment.kind === 'file' &&
      isPlayableVideoAttachment(attachment.name, attachment.mimeType) &&
      input.files[fileIndex] !== undefined,
  )
  if (playableVideos.length === 0) return []

  const remainingAttachmentSlots = Math.max(
    0,
    MAX_ATTACHMENTS - (input.usedSlotsBeforeBatch + input.prepared.length),
  )
  const existingImageCount =
    input.existingAttachments.filter((item) => item.kind === 'image').length +
    input.prepared.filter(({ attachment }) => attachment.kind === 'image').length
  const maxImages = modelMaxImagesPerMessage(selectedModelCapabilities)
  const remainingModelImageSlots =
    maxImages === undefined ? remainingAttachmentSlots : Math.max(0, maxImages - existingImageCount)
  let remainingSlots = Math.min(remainingAttachmentSlots, remainingModelImageSlots)
  if (remainingSlots <= 0) return []

  const { extractVideoKeyframes, MAX_VIDEO_KEYFRAMES } = await import('./video-keyframe-extraction')
  const keyframeAttachments: PreparedAttachment[] = []
  for (const { fileIndex } of playableVideos) {
    if (remainingSlots <= 0) break
    const file = input.files[fileIndex]
    if (!file) continue
    const frames = await extractVideoKeyframes(file, Math.min(MAX_VIDEO_KEYFRAMES, remainingSlots))
    if (frames.length === 0) continue
    const preparedFrames = await Promise.all(
      frames.map(async (frame) => {
        try {
          return await api.prepareImageAttachment(frame.bytes, frame.name, frame.mimeType)
        } catch (error) {
          logger.warn('Failed to prepare extracted video keyframe; continuing with video file', {
            frame: frame.name,
            error: ipcFailureMessage(error, 'Failed to prepare keyframe.'),
          })
          return null
        }
      }),
    )
    for (const attachment of preparedFrames) {
      if (!attachment) continue
      keyframeAttachments.push(attachment)
      remainingSlots -= 1
    }
  }
  return keyframeAttachments
}

export interface PrepareAndAttachInput {
  readonly projectPath: string | null
  readonly files: readonly File[]
  readonly overCapacity: number
  readonly existingAttachments: readonly PreparedAttachment[]
  readonly usedSlotsBeforeBatch: number
  readonly selectedModelCapabilities: ModelAttachmentCapabilities | undefined
  readonly addAttachments: (attachments: PreparedAttachment[]) => void
  readonly setAttachmentError: (error: string | null) => void
  readonly onToast: ((message: string) => void) | undefined
  readonly isCurrentDraft: () => boolean
  readonly returnFocus: () => void
}

async function prepareFilesAndKeyframes(input: PrepareAndAttachInput) {
  const { files, isCurrentDraft, selectedModelCapabilities } = input
  const prepared = await prepareSelectedFiles(input.projectPath, files)
  if (!isCurrentDraft()) {
    discardPreparedAttachments(prepared.map(({ attachment }) => attachment))
    return { status: 'draft-changed' as const, hadPrepared: prepared.length > 0 }
  }
  if (prepared.length === 0) {
    return { status: 'empty' as const }
  }
  const preparedAttachments = prepared.map(({ attachment }) => attachment)
  if (selectedModelCapabilities) {
    const modelRefusal = modelAttachmentLimitError({
      model: selectedModelCapabilities,
      attachments: [...input.existingAttachments, ...preparedAttachments],
    })
    if (modelRefusal !== null) {
      discardPreparedAttachments(preparedAttachments)
      return { status: 'refused' as const, message: modelRefusal }
    }
  }

  const keyframeAttachments = await prepareVideoKeyframeAttachments({
    prepared,
    files,
    existingAttachments: input.existingAttachments,
    usedSlotsBeforeBatch: input.usedSlotsBeforeBatch,
    selectedModelCapabilities,
  })
  if (!isCurrentDraft()) {
    discardPreparedAttachments([...preparedAttachments, ...keyframeAttachments])
    return { status: 'draft-changed' as const, hadPrepared: true }
  }

  let acceptedKeyframes = keyframeAttachments
  if (selectedModelCapabilities && acceptedKeyframes.length > 0) {
    const withKeyframesRefusal = modelAttachmentLimitError({
      model: selectedModelCapabilities,
      attachments: [...input.existingAttachments, ...preparedAttachments, ...acceptedKeyframes],
    })
    if (withKeyframesRefusal !== null) {
      discardPreparedAttachments(acceptedKeyframes)
      acceptedKeyframes = []
    }
  }

  return {
    status: 'ready' as const,
    prepared,
    attachments: [...preparedAttachments, ...acceptedKeyframes],
  }
}

export async function prepareAndAttach(input: PrepareAndAttachInput) {
  const { files, setAttachmentError, onToast, isCurrentDraft } = input
  try {
    setAttachmentError(null)
    const outcome = await trackAttachmentPreparation(
      prepareFilesAndKeyframes(input),
      files.map((file) => file.name),
    )
    if (outcome.status === 'draft-changed') {
      if (outcome.hadPrepared) onToast?.(DRAFT_CHANGED_MESSAGE)
      return
    }
    if (outcome.status === 'empty') {
      reportRefusal(NOTHING_ATTACHABLE_MESSAGE, setAttachmentError, onToast)
      return
    }
    if (outcome.status === 'refused') {
      reportRefusal(outcome.message, setAttachmentError, onToast)
      return
    }

    registerAttachmentPreviewUrls(outcome.prepared, files)
    input.addAttachments(outcome.attachments)
    input.returnFocus()
    onToast?.(
      attachedMessage(
        outcome.prepared.length,
        files.length - outcome.prepared.length,
        input.overCapacity,
      ),
    )
  } catch (err) {
    reportAttachmentError(err, setAttachmentError, onToast, isCurrentDraft)
  }
}

async function prepareClipboardImage() {
  const image = await api.readClipboardImage()
  if (!image) return null
  return api.prepareImageAttachment(image.bytes, PASTED_IMAGE_NAME, image.mimeType)
}

export async function attachClipboardImageFromShell(input: {
  readonly existingAttachments: readonly PreparedAttachment[]
  readonly selectedModelCapabilities: ModelAttachmentCapabilities | undefined
  readonly addAttachments: (attachments: PreparedAttachment[]) => void
  readonly isCurrentDraft: () => boolean
  readonly returnFocus: () => void
  readonly onToast: ((message: string) => void) | undefined
  readonly setAttachmentError: (error: string | null) => void
}) {
  try {
    input.setAttachmentError(null)
    const attachment = await trackAttachmentPreparation(prepareClipboardImage(), [
      PASTED_IMAGE_NAME,
    ])
    if (!attachment) return
    if (!input.isCurrentDraft()) {
      discardPreparedAttachments([attachment])
      input.onToast?.(DRAFT_CHANGED_MESSAGE)
      return
    }
    if (input.selectedModelCapabilities) {
      const modelRefusal = modelAttachmentLimitError({
        model: input.selectedModelCapabilities,
        attachments: [...input.existingAttachments, attachment],
      })
      if (modelRefusal !== null) {
        discardPreparedAttachments([attachment])
        reportRefusal(modelRefusal, input.setAttachmentError, input.onToast)
        return
      }
    }
    input.addAttachments([attachment])
    input.returnFocus()
    input.onToast?.('Attached 1 file.')
  } catch (err) {
    reportAttachmentError(err, input.setAttachmentError, input.onToast, input.isCurrentDraft)
  }
}
