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

export interface ValidateAndAttachInput {
  readonly projectPath: string | null
  readonly files: readonly File[]
  readonly existingAttachments: readonly PreparedAttachment[]
  readonly preparingPendingCount: number
  readonly initialStoreAttachments: number
  readonly initialStorePreparing: number
  readonly selectedModelCapabilities: ModelAttachmentCapabilities | undefined
  readonly addAttachments: (attachments: PreparedAttachment[]) => void
  readonly setAttachmentError: (error: string | null) => void
  readonly onToast: ((message: string) => void) | undefined
  readonly isCurrentDraft: () => boolean
  readonly returnFocus: () => void
}

function resolveLiveCapacity(
  host: FileAttachmentIntakeHost,
  input: {
    readonly existingAttachments: readonly PreparedAttachment[]
    readonly preparingPendingCount: number
    readonly initialStoreAttachments: number
    readonly initialStorePreparing: number
  },
) {
  const liveStoreAttachments = host.getLiveAttachments()
  const existingAttachments =
    input.initialStoreAttachments === input.existingAttachments.length ||
    liveStoreAttachments.length !== input.initialStoreAttachments
      ? liveStoreAttachments
      : input.existingAttachments
  const preparingCount = Math.max(
    0,
    input.preparingPendingCount + (host.getLivePreparingCount() - input.initialStorePreparing),
  )
  const usedSlots = existingAttachments.length + preparingCount
  return {
    existingAttachments,
    usedSlots,
    remainingSlots: Math.max(0, MAX_ATTACHMENTS - usedSlots),
  }
}

async function prepareFilesAndKeyframes(
  host: FileAttachmentIntakeHost,
  input: Omit<
    ValidateAndAttachInput,
    'preparingPendingCount' | 'initialStoreAttachments' | 'initialStorePreparing'
  > & { readonly usedSlotsBeforeBatch: number; readonly overCapacity: number },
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

export async function validateAndAttachFiles(
  host: FileAttachmentIntakeHost,
  input: ValidateAndAttachInput,
) {
  const { files, setAttachmentError, onToast, isCurrentDraft } = input
  const { existingAttachments, usedSlots, remainingSlots } = resolveLiveCapacity(host, input)
  if (remainingSlots <= 0) {
    reportRefusal(CAPACITY_MESSAGE, setAttachmentError, onToast)
    return
  }
  const candidateFiles = files.slice(0, remainingSlots)
  const imageRefusal = imageLimitRefusal(
    host,
    input.selectedModelCapabilities,
    existingAttachments,
    candidateFiles.filter(isStandaloneImageFile).length,
  )
  if (imageRefusal !== null) {
    reportRefusal(imageRefusal, setAttachmentError, onToast)
    return
  }
  const overCapacity = Math.max(0, files.length - remainingSlots)
  try {
    setAttachmentError(null)
    const outcome = await host.trackAttachmentPreparation(
      prepareFilesAndKeyframes(host, {
        ...input,
        existingAttachments,
        usedSlotsBeforeBatch: usedSlots,
        files: candidateFiles,
        overCapacity,
      }),
      candidateFiles.map((file) => file.name),
    )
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
    host.registerAttachmentPreviewUrls(outcome.prepared, candidateFiles)
    input.addAttachments(outcome.attachments)
    input.returnFocus()
    onToast?.(
      attachedMessage(
        outcome.prepared.length,
        candidateFiles.length - outcome.prepared.length,
        overCapacity,
      ),
    )
  } catch (err) {
    reportAttachmentError(host, err, setAttachmentError, onToast, isCurrentDraft)
  }
}

export async function attachClipboardImageFromShell(
  host: FileAttachmentIntakeHost,
  input: {
    readonly existingAttachments: readonly PreparedAttachment[]
    readonly preparingPendingCount: number
    readonly initialStoreAttachments: number
    readonly initialStorePreparing: number
    readonly selectedModelCapabilities: ModelAttachmentCapabilities | undefined
    readonly addAttachments: (attachments: PreparedAttachment[]) => void
    readonly isCurrentDraft: () => boolean
    readonly returnFocus: () => void
    readonly onToast: ((message: string) => void) | undefined
    readonly setAttachmentError: (error: string | null) => void
  },
) {
  const { existingAttachments, remainingSlots } = resolveLiveCapacity(host, input)
  if (remainingSlots <= 0) {
    reportRefusal(CAPACITY_MESSAGE, input.setAttachmentError, input.onToast)
    return
  }
  const imageRefusal = imageLimitRefusal(
    host,
    input.selectedModelCapabilities,
    existingAttachments,
    1,
  )
  if (imageRefusal !== null) {
    reportRefusal(imageRefusal, input.setAttachmentError, input.onToast)
    return
  }
  try {
    input.setAttachmentError(null)
    const attachment = await host.trackAttachmentPreparation(
      host.api
        .readClipboardImage()
        .then((image) =>
          image
            ? host.api.prepareImageAttachment(image.bytes, PASTED_IMAGE_NAME, image.mimeType)
            : null,
        ),
      [PASTED_IMAGE_NAME],
    )
    if (!attachment) return
    if (!input.isCurrentDraft()) {
      host.discardPreparedAttachments([attachment])
      input.onToast?.(host.draftChangedMessage)
      return
    }
    if (input.selectedModelCapabilities) {
      const modelRefusal = host.modelAttachmentLimitError({
        model: input.selectedModelCapabilities,
        attachments: [...existingAttachments, attachment],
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
