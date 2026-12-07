/**
 * The arguments the Session Host's attachment operations decode (ADR 0079). Each positional
 * argument has its own schema, and a refusal is the one message that names it.
 */
import { ATTACHMENT } from '@shared/constants/resource-limits'
import { Schema, SchemaCheck } from '@shared/schema'
import { ATTACHMENT_IMAGE_UPLOAD_CHUNK_BYTES } from '@shared/types/host-ui-machine-channels/attachments'
import { withArgumentRefusal } from './host-ui-argument-schemas'

/** The longest file name common file systems (ext4, APFS, NTFS in UTF-8) accept. */
const MAX_FILE_NAME_BYTES = 255
const BASE64_BYTES_PER_GROUP = 3
const BASE64_CHARACTERS_PER_GROUP = 4
const MAX_IMAGE_PART_BASE64_LENGTH =
  Math.ceil(ATTACHMENT_IMAGE_UPLOAD_CHUNK_BYTES / BASE64_BYTES_PER_GROUP) *
  BASE64_CHARACTERS_PER_GROUP
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u

/**
 * Whether a string is the canonical base64 `Buffer` writes, which is what the window sends. It
 * decodes and encodes again, in linear time: a regular expression over a whole 4 MiB part
 * overflows V8's regular expression stack ("Maximum call stack size exceeded") on Electron's Node.
 */
function isCanonicalBase64(value: string) {
  if (value.length % BASE64_CHARACTERS_PER_GROUP !== 0) return false
  return Buffer.from(value, 'base64').toString('base64') === value
}

export const projectPathArgumentSchema = withArgumentRefusal(
  Schema.String.pipe(Schema.check(SchemaCheck.minLength(1))),
  'Project path must be a non-empty string.',
)

export const attachmentPathsArgumentSchema = withArgumentRefusal(
  Schema.Array(Schema.String).pipe(Schema.check(SchemaCheck.maxItems(ATTACHMENT.MAX_COUNT))),
  `Attachment paths must be a list of at most ${String(ATTACHMENT.MAX_COUNT)} file paths.`,
)

/**
 * The file name a prompt attachment is written under, which the Host shows as its name: a single
 * Markdown file name of letters, digits, spaces, and `_ . · -`, so it can neither leave its
 * directory nor carry markup into the `[Attachment: …]` line the model reads.
 */
export const promptAttachmentNameArgumentSchema = withArgumentRefusal(
  Schema.String.pipe(
    Schema.check(SchemaCheck.pattern(/^[\p{L}\p{N}_·-][\p{L}\p{N}_. ·-]{0,124}\.md$/u)),
    Schema.check(
      Schema.makeFilter((name) => Buffer.byteLength(name, 'utf8') <= MAX_FILE_NAME_BYTES),
    ),
  ),
  'Attachment name must be a Markdown file name of letters, digits, spaces and _ . · -.',
)

export const attachmentTextArgumentSchema = withArgumentRefusal(
  Schema.String.pipe(Schema.check(SchemaCheck.minLength(1))),
  'Attachment text must be a non-empty string.',
)

export const operationIdArgumentSchema = withArgumentRefusal(
  Schema.String.pipe(Schema.check(SchemaCheck.minLength(1))),
  'Operation ID must be a non-empty string.',
)

/**
 * The bytes of a pasted image, or of one part of it, as base64: the Host UI transport carries
 * JSON. One part is at most `ATTACHMENT_IMAGE_UPLOAD_CHUNK_BYTES`; the image type itself is checked
 * when it is prepared.
 */
export const attachmentImagePartArgumentSchema = withArgumentRefusal(
  Schema.String.pipe(
    Schema.check(SchemaCheck.minLength(1)),
    Schema.check(SchemaCheck.maxLength(MAX_IMAGE_PART_BASE64_LENGTH)),
    Schema.check(Schema.makeFilter(isCanonicalBase64)),
  ),
  'Attachment image bytes must be non-empty base64 of at most one upload part.',
)

export const attachmentImageFileNameArgumentSchema = withArgumentRefusal(
  Schema.String.pipe(
    Schema.check(SchemaCheck.minLength(1)),
    Schema.check(
      Schema.makeFilter((name) => Buffer.byteLength(name, 'utf8') <= MAX_FILE_NAME_BYTES),
    ),
  ),
  'Attachment image name must be a non-empty file name.',
)

/** Empty when the browser could not type the blob; preparation then reads the type from the name. */
export const attachmentImageMimeTypeArgumentSchema = withArgumentRefusal(
  Schema.String,
  'Attachment image type must be a media type string.',
)

export const imageUploadIdArgumentSchema = withArgumentRefusal(
  Schema.String.pipe(Schema.check(SchemaCheck.pattern(UUID_PATTERN))),
  'Image upload ID must be a UUID.',
)

export const imageUploadOffsetArgumentSchema = withArgumentRefusal(
  Schema.Number.pipe(
    Schema.check(Schema.makeFilter((offset) => Number.isSafeInteger(offset) && offset >= 0)),
  ),
  'Image upload offset must be a whole number of bytes.',
)

/** Names the upload a pasted image's last part completes, sent after its earlier parts. */
export const imageUploadCompletionArgumentSchema = withArgumentRefusal(
  Schema.Struct({
    uploadId: Schema.String.pipe(Schema.check(SchemaCheck.pattern(UUID_PATTERN))),
    offset: Schema.Number.pipe(
      Schema.check(Schema.makeFilter((offset) => Number.isSafeInteger(offset) && offset >= 0)),
    ),
  }),
  'Image upload must name its upload ID and the offset of its last part.',
)
