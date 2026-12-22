/**
 * Video keyframe preparation for the lazy file-attachment intake chunk. Imports no modules from
 * the initial or chat-surface graph; shared helpers arrive through `FileAttachmentIntakeHost`.
 */
import type { PreparedAttachment } from '@shared/types/agent'
import type { ModelAttachmentCapabilities } from '@shared/utils/attachment-limits'
import type { FileAttachmentIntakeHost } from './file-attachment-intake-host'
import { extractVideoKeyframes, MAX_VIDEO_KEYFRAMES } from './video-keyframe-extraction'

export interface PreparedFileResult {
  readonly attachment: PreparedAttachment
  readonly fileIndex: number
}

export async function prepareVideoKeyframeAttachments(
  host: FileAttachmentIntakeHost,
  input: {
    readonly maxAttachments: number
    readonly prepared: readonly PreparedFileResult[]
    readonly files: readonly File[]
    readonly existingAttachments: readonly PreparedAttachment[]
    readonly usedSlotsBeforeBatch: number
    readonly selectedModelCapabilities: ModelAttachmentCapabilities | undefined
  },
) {
  const { selectedModelCapabilities } = input
  if (!host.modelSupportsImageInput(selectedModelCapabilities)) return []

  const playableVideos = input.prepared.filter(
    ({ attachment, fileIndex }) =>
      attachment.kind === 'file' &&
      host.isPlayableVideoAttachment(attachment.name, attachment.mimeType) &&
      input.files[fileIndex] !== undefined,
  )
  if (playableVideos.length === 0) return []

  const remainingAttachmentSlots = Math.max(
    0,
    input.maxAttachments - (input.usedSlotsBeforeBatch + input.prepared.length),
  )
  const existingImageCount =
    input.existingAttachments.filter((item) => item.kind === 'image').length +
    input.prepared.filter(({ attachment }) => attachment.kind === 'image').length
  const maxImages = host.modelMaxImagesPerMessage(selectedModelCapabilities)
  const remainingModelImageSlots =
    maxImages === undefined ? remainingAttachmentSlots : Math.max(0, maxImages - existingImageCount)
  let remainingSlots = Math.min(remainingAttachmentSlots, remainingModelImageSlots)
  if (remainingSlots <= 0) return []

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
          return await host.api.prepareImageAttachment(frame.bytes, frame.name, frame.mimeType)
        } catch (error) {
          host.logger.warn(
            'Failed to prepare extracted video keyframe; continuing with video file',
            {
              frame: frame.name,
              error: host.ipcFailureMessage(error, 'Failed to prepare keyframe.'),
            },
          )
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
