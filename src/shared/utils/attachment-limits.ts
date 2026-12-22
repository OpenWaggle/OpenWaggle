import { ATTACHMENT, BYTES_PER_KIBIBYTE } from '../constants/resource-limits'
import type { AttachmentKind, PreparedAttachment } from '../types/agent'
import type { ModelInputLimits, ModelInputModality } from '../types/llm'

/** Everything the message total reads: a prepared attachment, or a record shaped like one. */
type CountedAttachment = Pick<PreparedAttachment, 'kind' | 'sizeBytes'>

const VIDEO_EXTENSION_PATTERN = /\.(?:mp4|m4v|webm|mov|mkv|avi|ogv)$/iu
const PLAYABLE_VIDEO_EXTENSION_PATTERN = /\.(?:mp4|m4v|webm|mov)$/iu
const PLAYABLE_VIDEO_MIME_TYPES = new Set(['video/mp4', 'video/webm', 'video/quicktime'])

/** Pi's default base64 resize budget when a model declares no `images.resize.maxBytes` (ADR 0068). */
const PI_DEFAULT_IMAGE_MAX_BASE64_BYTES = 4_718_592
const BASE64_BYTES_PER_GROUP = 3
const BASE64_CHARACTERS_PER_GROUP = 4
const BYTES_PER_MEBIBYTE = BYTES_PER_KIBIBYTE * BYTES_PER_KIBIBYTE
const UTF8_ENCODER = new TextEncoder()

/** Maximum allowed byte size for one attachment of `kind`. */
export function attachmentMaxSizeBytes(kind: AttachmentKind) {
  if (kind === 'image') return ATTACHMENT.MAX_IMAGE_SIZE_BYTES
  if (kind === 'file') return ATTACHMENT.MAX_FILE_SIZE_BYTES
  return ATTACHMENT.MAX_SIZE_BYTES
}

/** Whether `kind` counts towards the 20 MiB inline text/PDF document budget. */
export function countsTowardsDocumentTotal(kind: AttachmentKind) {
  return kind !== 'image' && kind !== 'file'
}

/**
 * The bytes one message's attachment total counts: text and PDF documents. Pi reduces every prompt
 * image to the budget the selected model declares (ADR 0068), and copy-only `file` attachments
 * (videos, archives, binary files) live on disk and pass by path rather than inline text (ADR 0076
 * amendment).
 */
export function countedAttachmentBytes(attachments: readonly CountedAttachment[]) {
  return attachments.reduce(
    (total, attachment) =>
      countsTowardsDocumentTotal(attachment.kind) ? total + attachment.sizeBytes : total,
    0,
  )
}

/** Whether the documents in one message exceed the message total. */
export function exceedsAttachmentTotalBytes(attachments: readonly CountedAttachment[]) {
  return countedAttachmentBytes(attachments) > ATTACHMENT.MAX_TOTAL_SIZE_BYTES
}

export function isVideoMimeType(mimeType: string) {
  return mimeType.toLowerCase().startsWith('video/')
}

export function isVideoFileName(fileName: string) {
  return VIDEO_EXTENSION_PATTERN.test(fileName)
}

export function isPlayableVideoAttachment(fileName: string, mimeType: string) {
  return (
    PLAYABLE_VIDEO_MIME_TYPES.has(mimeType.toLowerCase()) ||
    PLAYABLE_VIDEO_EXTENSION_PATTERN.test(fileName)
  )
}

export interface ModelAttachmentCapabilities {
  readonly name: string
  readonly input?: readonly ModelInputModality[]
  readonly inputLimits?: ModelInputLimits
}

/** Whether a model accepts inline image attachments (defaults to true when metadata is absent). */
export function modelSupportsImageInput(
  model: Pick<ModelAttachmentCapabilities, 'input'> | undefined,
) {
  return model?.input === undefined ? true : model.input.includes('image')
}

/** Maximum inline images allowed in one message by the model's declared Pi `inputLimits`. */
export function modelMaxImagesPerMessage(
  model: Pick<ModelAttachmentCapabilities, 'inputLimits'> | undefined,
) {
  const maxPerMessage = model?.inputLimits?.images?.maxPerMessage
  const maxPerRequest = model?.inputLimits?.images?.maxPerRequest
  if (maxPerMessage !== undefined && maxPerRequest !== undefined) {
    return Math.min(maxPerMessage, maxPerRequest)
  }
  return maxPerMessage ?? maxPerRequest
}

function formatLimitBytes(bytes: number) {
  if (bytes >= BYTES_PER_MEBIBYTE) {
    const mib = bytes / BYTES_PER_MEBIBYTE
    return `${Number.isInteger(mib) ? String(mib) : mib.toFixed(1)} MB`
  }
  if (bytes >= BYTES_PER_KIBIBYTE) {
    const kib = bytes / BYTES_PER_KIBIBYTE
    return `${Number.isInteger(kib) ? String(kib) : kib.toFixed(1)} KB`
  }
  return `${String(bytes)} B`
}

function estimatedBase64Bytes(rawBytes: number) {
  return Math.ceil(rawBytes / BASE64_BYTES_PER_GROUP) * BASE64_CHARACTERS_PER_GROUP
}

interface RawModelImageResizeLimits {
  /** Pi's TypeBox schema emits explicit undefined for optional resize fields. */
  readonly maxWidth?: number | undefined
  /** Pi's TypeBox schema emits explicit undefined for optional resize fields. */
  readonly maxHeight?: number | undefined
  /** Pi's TypeBox schema emits explicit undefined for optional resize fields. */
  readonly maxBytes?: number | undefined
  /** Pi's TypeBox schema emits explicit undefined for optional resize fields. */
  readonly jpegQuality?: number | undefined
}

interface RawModelImageLimits {
  /** Pi's TypeBox schema emits explicit undefined for optional image limit fields. */
  readonly resize?: RawModelImageResizeLimits | undefined
  /** Pi's TypeBox schema emits explicit undefined for optional image limit fields. */
  readonly maxPerMessage?: number | undefined
  /** Pi's TypeBox schema emits explicit undefined for optional image limit fields. */
  readonly maxPerRequest?: number | undefined
}

interface RawModelInputLimits {
  /** Pi's TypeBox schema emits explicit undefined for optional input limit fields. */
  readonly maxRequestBytes?: number | undefined
  /** Pi's TypeBox schema emits explicit undefined for optional input limit fields. */
  readonly images?: RawModelImageLimits | undefined
}

function normalizeResizeLimits(resize: RawModelImageResizeLimits | undefined) {
  if (!resize) return undefined
  const copied = {
    ...(resize.maxWidth === undefined ? {} : { maxWidth: resize.maxWidth }),
    ...(resize.maxHeight === undefined ? {} : { maxHeight: resize.maxHeight }),
    ...(resize.maxBytes === undefined ? {} : { maxBytes: resize.maxBytes }),
    ...(resize.jpegQuality === undefined ? {} : { jpegQuality: resize.jpegQuality }),
  }
  return Object.keys(copied).length > 0 ? copied : undefined
}

function normalizeImageLimits(images: RawModelInputLimits['images']) {
  if (!images) return undefined
  const resize = normalizeResizeLimits(images.resize)
  const copied = {
    ...(resize === undefined ? {} : { resize }),
    ...(images.maxPerMessage === undefined ? {} : { maxPerMessage: images.maxPerMessage }),
    ...(images.maxPerRequest === undefined ? {} : { maxPerRequest: images.maxPerRequest }),
  }
  return Object.keys(copied).length > 0 ? copied : undefined
}

/** Copies Pi's `model.inputLimits` into an exact-optional `ModelInputLimits` DTO. */
export function normalizeModelInputLimits(limits: RawModelInputLimits | undefined) {
  if (!limits) return undefined
  const images = normalizeImageLimits(limits.images)
  const normalized: ModelInputLimits = {
    ...(limits.maxRequestBytes === undefined ? {} : { maxRequestBytes: limits.maxRequestBytes }),
    ...(images === undefined ? {} : { images }),
  }
  return Object.keys(normalized).length > 0 ? normalized : undefined
}

function checkModelImageLimits(model: ModelAttachmentCapabilities, imageCount: number) {
  if (imageCount === 0) return null
  if (!modelSupportsImageInput(model)) {
    return `${model.name} does not support image attachments.`
  }
  const maxPerMessage = model.inputLimits?.images?.maxPerMessage
  if (maxPerMessage !== undefined && imageCount > maxPerMessage) {
    return `${model.name} accepts at most ${String(maxPerMessage)} image${maxPerMessage === 1 ? '' : 's'} per message.`
  }
  const maxPerRequest = model.inputLimits?.images?.maxPerRequest
  if (maxPerRequest !== undefined && imageCount > maxPerRequest) {
    return `${model.name} accepts at most ${String(maxPerRequest)} image${maxPerRequest === 1 ? '' : 's'} per request.`
  }
  return null
}

function estimateRequestPayloadBytes(
  attachments: readonly Pick<PreparedAttachment, 'kind' | 'sizeBytes' | 'extractedText'>[],
  promptText: string,
  imageResizeCap: number,
) {
  let estimatedBytes = UTF8_ENCODER.encode(promptText).byteLength
  for (const attachment of attachments) {
    if (attachment.extractedText) {
      estimatedBytes += UTF8_ENCODER.encode(attachment.extractedText).byteLength
    }
    if (attachment.kind === 'image') {
      estimatedBytes += Math.min(estimatedBase64Bytes(attachment.sizeBytes), imageResizeCap)
    }
  }
  return estimatedBytes
}

/**
 * Validates attachments against the selected Pi model's declared `input` modalities and
 * `inputLimits` (ADR 0068 amendment). Returns a user-facing refusal naming the model and limit, or
 * null when allowed. Copy-only `file` attachments pass by disk path and are always allowed.
 */
export function modelAttachmentLimitError(input: {
  readonly model: ModelAttachmentCapabilities
  readonly attachments: readonly Pick<
    PreparedAttachment,
    'kind' | 'name' | 'sizeBytes' | 'extractedText'
  >[]
  readonly promptText?: string
}) {
  const { model, attachments, promptText = '' } = input
  const imageCount = attachments.filter((attachment) => attachment.kind === 'image').length
  const imageRefusal = checkModelImageLimits(model, imageCount)
  if (imageRefusal !== null) return imageRefusal

  const maxRequestBytes = model.inputLimits?.maxRequestBytes
  if (maxRequestBytes === undefined) return null

  const imageResizeCap =
    model.inputLimits?.images?.resize?.maxBytes ?? PI_DEFAULT_IMAGE_MAX_BASE64_BYTES
  const estimatedBytes = estimateRequestPayloadBytes(attachments, promptText, imageResizeCap)
  if (estimatedBytes > maxRequestBytes) {
    return `${model.name} has a ${formatLimitBytes(maxRequestBytes)} request limit. Remove some attachments or shorten your message.`
  }
  return null
}
