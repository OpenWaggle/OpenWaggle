import { match } from '@diegogbrisa/ts-match'
import { ATTACHMENT, BYTES_PER_KIBIBYTE } from '@shared/constants/resource-limits'
import { utf8ByteLength } from '@shared/utils/utf8-byte-length'
import { platformPath } from '../platform/platform-services'

/** The image type a file name says, for a blob the browser could not type. */
function imageMimeTypeFromName(fileName: string) {
  return match(platformPath().extname(fileName).toLowerCase())
    .with('.png', () => 'image/png')
    .with('.jpg', '.jpeg', () => 'image/jpeg')
    .with('.webp', () => 'image/webp')
    .with('.gif', () => 'image/gif')
    .with('.heic', () => 'image/heic')
    .with('.heif', () => 'image/heif')
    .with('.bmp', () => 'image/bmp')
    .with('.svg', () => 'image/svg+xml')
    .otherwise(() => null)
}

function imageAttachmentExtension(mimeType: string) {
  return (
    match(mimeType)
      .with('image/png', () => '.png')
      .with('image/jpeg', () => '.jpg')
      .with('image/webp', () => '.webp')
      .with('image/gif', () => '.gif')
      // A HEIC is written as one so the Host decodes it, a sequence included (`isHeicImageMimeType`).
      .with('image/heic', 'image/heic-sequence', () => '.heic')
      .with('image/heif', 'image/heif-sequence', () => '.heif')
      .otherwise(() => null)
  )
}

/** Leaves room under the 255 bytes file systems accept for the copy's directory to stay short. */
const MAX_IMAGE_COPY_NAME_BYTES = 200
/** What Windows refuses in a file name, and control characters everywhere. */
const NON_PORTABLE_NAME_CHARACTERS = /[<>:"/\\|?*\p{Cc}]/gu
const WINDOWS_RESERVED_STEM = /^(?:con|prn|aux|nul|com\d|lpt\d)$/iu

/**
 * The stem the copy is written under. The name becomes a real file the Host names the attachment
 * after, so a resource title or a pasted name must be one every platform can write.
 */
function portableImageStem(stem: string, extension: string) {
  const budget = MAX_IMAGE_COPY_NAME_BYTES - utf8ByteLength(extension)
  let bounded = ''
  for (const character of stem.replaceAll(NON_PORTABLE_NAME_CHARACTERS, '_').trim()) {
    if (utf8ByteLength(bounded + character) > budget) break
    bounded += character
  }
  // Windows drops a trailing dot or space, and a reserved stem names a device, not a file.
  const trimmed = bounded.replace(/[. ]+$/u, '')
  if (!trimmed) return 'image'
  return WINDOWS_RESERVED_STEM.test(trimmed) ? `_${trimmed}` : trimmed
}

function compatibleImageAttachmentName(fileName: string, mimeType: string, extension: string) {
  const path = platformPath()
  const candidate = path.basename(fileName)
  const candidateExtension = path.extname(candidate)
  const stem = candidate.slice(0, candidate.length - candidateExtension.length)
  const nameExtension =
    imageMimeTypeFromName(candidate) === mimeType ? candidateExtension : extension
  return `${portableImageStem(stem, nameExtension)}${nameExtension}`
}

/** Refuses an image larger than the app reads in one piece (ADR 0068), before anything is written. */
export function assertImageAttachmentSize(byteLength: number, fileName: string) {
  if (byteLength <= ATTACHMENT.MAX_IMAGE_SIZE_BYTES) return
  throw new Error(
    `Attachment exceeds ${String(ATTACHMENT.MAX_IMAGE_SIZE_BYTES / (BYTES_PER_KIBIBYTE * BYTES_PER_KIBIBYTE))} MB: ${platformPath().basename(fileName)}`,
  )
}

/**
 * The file name an image that exists only as bytes is written under: the name the person sees,
 * with the extension of its real type. A blob the browser could not type (a pasted HEIC, for one)
 * is typed by its name instead.
 */
export function imageAttachmentCopyName(input: {
  readonly fileName: string
  readonly mimeType: string
}) {
  const mimeType =
    input.mimeType.split(';')[0]?.trim().toLowerCase() ||
    (imageMimeTypeFromName(input.fileName) ?? '')
  const extension = imageAttachmentExtension(mimeType)
  if (!extension) {
    throw new Error(
      `Unsupported Session image type: ${mimeType || platformPath().basename(input.fileName)}`,
    )
  }
  return compatibleImageAttachmentName(input.fileName, mimeType, extension)
}
