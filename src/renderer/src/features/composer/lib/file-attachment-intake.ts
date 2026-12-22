/**
 * File attachment intake and video keyframe extraction, loaded lazily on the first drop, paste, or
 * file-picker selection. Imports no modules from the initial or chat-surface graph; shared helpers
 * arrive through `FileAttachmentIntakeHost` so Rolldown splits no extra chat-ready chunks.
 */
import type { PreparedAttachment } from '@shared/types/agent'
import type { ModelAttachmentCapabilities } from '@shared/utils/attachment-limits'
import type { FileAttachmentIntakeHost } from './file-attachment-intake-host'
import { prepareVideoKeyframeAttachments } from './file-attachment-video-keyframes'

const MAX_ATTACHMENTS = 5
const PASTED_IMAGE_NAME = 'pasted-image.png'
const CAPACITY_MESSAGE = `A message can include up to ${String(MAX_ATTACHMENTS)} attachments.`
const ATTACHMENT_FAILED_MESSAGE = 'Failed to prepare attachments.'
const NOTHING_ATTACHABLE_MESSAGE =
  'Nothing here could be attached: only files on disk and images can be.'
const IMAGE_EXTENSION_PATTERN = /\.(?:bmp|gif|heic|heif|jpe?g|png|svg|webp)$/iu

function isStandaloneImageFile(file: File) {
  return file.type.startsWith('image/') || IMAGE_EXTENSION_PATTERN.test(file.name)
}

function imageLimitRefusal(
  host: FileAttachmentIntakeHost,
  model: ModelAttachmentCapabilities | undefined,
  existingAttachments: readonly PreparedAttachment[],
  incomingImageCount: number,
) {
  if (!model || incomingImageCount === 0) return null
  if (!host.modelSupportsImageInput(model)) {
    return `${model.name} does not support image attachments.`
  }
  const existingImageCount = existingAttachments.filter((item) => item.kind === 'image').length
  const maxImages = host.modelMaxImagesPerMessage(model)
  if (maxImages !== undefined && existingImageCount + incomingImageCount > maxImages) {
    return `${model.name} accepts at most ${String(maxImages)} image${maxImages === 1 ? '' : 's'} per message.`
  }
  return null
}

function reportAttachmentError(
  host: FileAttachmentIntakeHost,
  err: unknown,
  setAttachmentError: (error: string | null) => void,
  onToast: ((message: string) => void) | undefined,
  isCurrentDraft: () => boolean = () => true,
) {
  const message = host.ipcFailureMessage(err, ATTACHMENT_FAILED_MESSAGE)
  host.logger.warn('Failed to prepare selected file attachments', { error: message })
  if (isCurrentDraft()) setAttachmentError(message)
  onToast?.(message)
}

function reportRefusal(
  message: string,
  setAttachmentError: (error: string | null) => void,
  onToast: ((message: string) => void) | undefined,
) {
  setAttachmentError(message)
  onToast?.(message)
}

function prepareSelectedFiles(
  host: FileAttachmentIntakeHost,
  projectPath: string | null,
  files: readonly File[],
) {
  return projectPath === null
    ? host.api.prepareChatAttachments(files)
    : host.api.prepareAttachments(projectPath, files)
}

function attachedMessage(attached: number, skipped: number, overCapacity: number) {
  const parts = [`Attached ${String(attached)} file${attached === 1 ? '' : 's'}.`]
  if (skipped > 0) {
    parts.push(`${String(skipped)} could not be attached: only files on disk and images can be.`)
  }
  if (overCapacity > 0) parts.push(CAPACITY_MESSAGE)
  return parts.join(' ')
}

export interface ValidateAndAttachTrackedInput {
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

async function prepareFilesAndKeyframes(
  host: FileAttachmentIntakeHost,
  input: ValidateAndAttachTrackedInput,
) {
  const { files, isCurrentDraft, selectedModelCapabilities } = input
  const prepared = await prepareSelectedFiles(host, input.projectPath, files)
  if (!isCurrentDraft()) {
    host.discardPreparedAttachments(prepared.map(({ attachment }) => attachment))
    return { status: 'draft-changed' as const, hadPrepared: prepared.length > 0 }
  }
  if (prepared.length === 0) return { status: 'empty' as const }

  const preparedAttachments = prepared.map(({ attachment }) => attachment)
  if (selectedModelCapabilities) {
    const modelRefusal = host.modelAttachmentLimitError({
      model: selectedModelCapabilities,
      attachments: [...input.existingAttachments, ...preparedAttachments],
    })
    if (modelRefusal !== null) {
      host.discardPreparedAttachments(preparedAttachments)
      return { status: 'refused' as const, message: modelRefusal }
    }
  }

  const keyframeAttachments = await prepareVideoKeyframeAttachments(host, {
    maxAttachments: MAX_ATTACHMENTS,
    prepared,
    files,
    existingAttachments: input.existingAttachments,
    usedSlotsBeforeBatch: input.usedSlotsBeforeBatch,
    selectedModelCapabilities,
  })
  if (!isCurrentDraft()) {
    host.discardPreparedAttachments([...preparedAttachments, ...keyframeAttachments])
    return { status: 'draft-changed' as const, hadPrepared: true }
  }

  let acceptedKeyframes = keyframeAttachments
  if (selectedModelCapabilities && acceptedKeyframes.length > 0) {
    const withKeyframesRefusal = host.modelAttachmentLimitError({
      model: selectedModelCapabilities,
      attachments: [...input.existingAttachments, ...preparedAttachments, ...acceptedKeyframes],
    })
    if (withKeyframesRefusal !== null) {
      host.discardPreparedAttachments(acceptedKeyframes)
      acceptedKeyframes = []
    }
  }

  return {
    status: 'ready' as const,
    prepared,
    attachments: [...preparedAttachments, ...acceptedKeyframes],
  }
}

export async function validateAndAttachTrackedFiles(
  host: FileAttachmentIntakeHost,
  input: ValidateAndAttachTrackedInput,
) {
  const { files, setAttachmentError, onToast, isCurrentDraft } = input
  const imageRefusal = imageLimitRefusal(
    host,
    input.selectedModelCapabilities,
    input.existingAttachments,
    files.filter(isStandaloneImageFile).length,
  )
  if (imageRefusal !== null) {
    reportRefusal(imageRefusal, setAttachmentError, onToast)
    return
  }
  try {
    setAttachmentError(null)
    const outcome = await prepareFilesAndKeyframes(host, input)
    if (outcome.status === 'draft-changed') {
      if (outcome.hadPrepared) onToast?.(host.draftChangedMessage)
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
    host.registerAttachmentPreviewUrls(outcome.prepared, files)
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
    reportAttachmentError(host, err, setAttachmentError, onToast, isCurrentDraft)
  }
}

export async function attachClipboardImageTracked(
  host: FileAttachmentIntakeHost,
  input: {
    readonly existingAttachments: readonly PreparedAttachment[]
    readonly selectedModelCapabilities: ModelAttachmentCapabilities | undefined
    readonly addAttachments: (attachments: PreparedAttachment[]) => void
    readonly isCurrentDraft: () => boolean
    readonly returnFocus: () => void
    readonly onToast: ((message: string) => void) | undefined
    readonly setAttachmentError: (error: string | null) => void
  },
) {
  const imageRefusal = imageLimitRefusal(
    host,
    input.selectedModelCapabilities,
    input.existingAttachments,
    1,
  )
  if (imageRefusal !== null) {
    reportRefusal(imageRefusal, input.setAttachmentError, input.onToast)
    return
  }
  try {
    input.setAttachmentError(null)
    const image = await host.api.readClipboardImage()
    const attachment = image
      ? await host.api.prepareImageAttachment(image.bytes, PASTED_IMAGE_NAME, image.mimeType)
      : null
    if (!attachment) return
    if (!input.isCurrentDraft()) {
      host.discardPreparedAttachments([attachment])
      input.onToast?.(host.draftChangedMessage)
      return
    }
    if (input.selectedModelCapabilities) {
      const modelRefusal = host.modelAttachmentLimitError({
        model: input.selectedModelCapabilities,
        attachments: [...input.existingAttachments, attachment],
      })
      if (modelRefusal !== null) {
        host.discardPreparedAttachments([attachment])
        reportRefusal(modelRefusal, input.setAttachmentError, input.onToast)
        return
      }
    }
    input.addAttachments([attachment])
    input.returnFocus()
    input.onToast?.('Attached 1 file.')
  } catch (err) {
    reportAttachmentError(host, err, input.setAttachmentError, input.onToast, input.isCurrentDraft)
  }
}
