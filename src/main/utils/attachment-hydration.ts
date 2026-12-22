import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import { BYTES_PER_KIBIBYTE } from '@shared/constants/resource-limits'
import type { HydratedAttachment, PreparedAttachment } from '@shared/types/agent'
import { attachmentMaxSizeBytes } from '@shared/utils/attachment-limits'
import { sha256 } from '../adapters/platform/hashing'
import { runPlatformEffect } from '../platform/platform-services'
import { resolvePreparedAttachmentCapability } from './attachment-registry'
import { extractAttachmentText } from './attachment-text-extraction'
import { streamFileSha256 } from './chat-folder-copy'

/**
 * Verifies the prepared file is still a regular file of the prepared size and under its kind's
 * limit.
 */
function verifyPreparedFileStats(preparedAttachment: PreparedAttachment) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const stats = yield* fs.stat(preparedAttachment.path)
    if (stats.type !== 'File') {
      return yield* Effect.fail(
        new Error(`Attachment is no longer a file: ${preparedAttachment.name}`),
      )
    }
    const maxSizeBytes = attachmentMaxSizeBytes(preparedAttachment.kind)
    const size = Number(stats.size)
    if (size > maxSizeBytes) {
      return yield* Effect.fail(
        new Error(
          `Attachment exceeds ${String(maxSizeBytes / (BYTES_PER_KIBIBYTE * BYTES_PER_KIBIBYTE))} MB: ${preparedAttachment.name}`,
        ),
      )
    }
    if (size !== preparedAttachment.sizeBytes) {
      return yield* Effect.fail(
        new Error(`Attachment changed after it was prepared: ${preparedAttachment.name}`),
      )
    }
  })
}

/**
 * The attachment file's bytes, after checking it is still the file that was prepared: a file, under
 * its kind's limit, of the prepared size.
 */
function readPreparedFile(preparedAttachment: PreparedAttachment) {
  return Effect.gen(function* () {
    yield* verifyPreparedFileStats(preparedAttachment)
    const fs = yield* FileSystem.FileSystem
    const bytes = yield* fs.readFile(preparedAttachment.path)
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  })
}

async function hydrateAttachmentSource(
  attachment: PreparedAttachment,
  validateCapability: boolean,
) {
  const preparedAttachment = validateCapability
    ? await resolvePreparedAttachmentCapability(attachment)
    : attachment
  const needsBinarySource = preparedAttachment.kind === 'image' || preparedAttachment.kind === 'pdf'
  if (!needsBinarySource && preparedAttachment.extractedText) {
    const result: HydratedAttachment = { ...preparedAttachment, source: null }
    return result
  }

  if (preparedAttachment.kind === 'file') {
    await runPlatformEffect(verifyPreparedFileStats(preparedAttachment))
    const hydratedSha256 = await streamFileSha256(preparedAttachment.path)
    if (preparedAttachment.contentSha256 && hydratedSha256 !== preparedAttachment.contentSha256) {
      throw new Error(`Attachment changed after it was prepared: ${preparedAttachment.name}`)
    }
    const result: HydratedAttachment = {
      ...preparedAttachment,
      contentSha256: hydratedSha256,
      extractedText: '',
      source: null,
    }
    return result
  }

  const buffer = await runPlatformEffect(readPreparedFile(preparedAttachment))
  const hydratedSha256 = sha256(buffer, 'hex')
  if (preparedAttachment.contentSha256 && hydratedSha256 !== preparedAttachment.contentSha256) {
    throw new Error(`Attachment changed after it was prepared: ${preparedAttachment.name}`)
  }
  const extractedText = preparedAttachment.extractedText
    ? preparedAttachment.extractedText
    : await extractAttachmentText({
        kind: preparedAttachment.kind,
        mimeType: preparedAttachment.mimeType,
        buffer,
        attachmentName: preparedAttachment.name,
      })

  if (!needsBinarySource) {
    const result: HydratedAttachment = {
      ...preparedAttachment,
      contentSha256: hydratedSha256,
      extractedText,
      source: null,
    }
    return result
  }

  const result: HydratedAttachment = {
    ...preparedAttachment,
    contentSha256: hydratedSha256,
    extractedText,
    source: {
      type: 'data',
      value: buffer.toString('base64'),
      mimeType: attachment.mimeType,
    },
  }
  return result
}

export async function hydrateAttachmentSources(attachments: readonly PreparedAttachment[]) {
  // Independent per-attachment reads; Promise.all preserves input order.
  return Promise.all(attachments.map((attachment) => hydrateAttachmentSource(attachment, true)))
}
