import { ATTACHMENT, BYTES_PER_KIBIBYTE } from '@shared/constants/resource-limits'
import type { AttachmentOrigin, PreparedAttachment } from '@shared/types/agent'
import { countsTowardsDocumentTotal } from '@shared/utils/attachment-limits'
import { sha256 } from '../adapters/platform/hashing'
import {
  openGuardedFile,
  type ProtectedFileHandle,
} from '../adapters/protected-files/protected-files'
import { platformPath } from '../platform/platform-services'
import {
  type AttachmentPreparationEntry,
  attachmentReadPlan,
  attachmentSizeLimitError,
  canonicalFileOf,
  type CanonicalFolders,
  normalizePreparationEntries,
} from './attachment-read-plan'
import {
  removeStagedTempFile,
  streamStageAttachmentFromHandle,
  writeTempAttachment,
} from './attachment-temp-directory'
import { extractAttachmentText } from './attachment-text-extraction'
import { assertCanonicalDirectoryRoots } from './canonical-directory-roots'
import { convertHeicToAttachmentImage, isHeicImageMimeType } from './heic-image-conversion'
import { isPathInsideDirectory } from './project-path-validation'

export type { AttachmentPreparationEntry }

/** Internal snapshot persisted by the Session Host; never exposed to renderer clients. */
export interface PreparedAttachmentSnapshot extends PreparedAttachment {
  readonly immutableSourceBase64: string
  /** Temporary disk path holding streamed copy-only `file` bytes before commit into staged storage. */
  readonly stagedFilePath?: string
}

/** Remove Host-only snapshot bytes before a prepared attachment crosses a process boundary. */
export function toPublicPreparedAttachment(attachment: PreparedAttachment) {
  return {
    id: attachment.id,
    kind: attachment.kind,
    ...(attachment.origin ? { origin: attachment.origin } : {}),
    name: attachment.name,
    path: attachment.path,
    mimeType: attachment.mimeType,
    sizeBytes: attachment.sizeBytes,
    ...(attachment.contentSha256 ? { contentSha256: attachment.contentSha256 } : {}),
    extractedText: attachment.extractedText,
    ...(attachment.browserPreview ? { browserPreview: { ...attachment.browserPreview } } : {}),
  }
}

const ATTACHMENT_READ_CHUNK_BYTES = 64 * BYTES_PER_KIBIBYTE

/** Chunked, so the memory held is the file read, not `maxBytes` per attachment (ADR 0068). */
async function readBoundedAttachment(
  handle: ProtectedFileHandle,
  filePath: string,
  maxBytes: number,
) {
  const chunks: Buffer[] = []
  const chunk = Buffer.allocUnsafe(ATTACHMENT_READ_CHUNK_BYTES)
  let offset = 0
  let readBytes = 1
  while (readBytes > 0) {
    readBytes = await handle.read(chunk, 0, chunk.byteLength, offset)
    offset += readBytes
    if (offset > maxBytes) throw attachmentSizeLimitError(filePath, maxBytes)
    chunks.push(Buffer.from(chunk.subarray(0, readBytes)))
  }
  return Buffer.concat(chunks, offset)
}

type AttachmentSnapshot =
  | {
      readonly storage: 'memory'
      readonly buffer: Buffer
      readonly kind: Exclude<PreparedAttachment['kind'], 'file'>
      readonly mimeType: string
      readonly name: string
      readonly origin: AttachmentOrigin
      readonly path: string
      readonly sizeBytes: number
      readonly browserPreview?: PreparedAttachment['browserPreview']
      readonly browserAnnotationText?: string
    }
  | {
      readonly storage: 'staged-disk'
      readonly stagedFilePath: string
      readonly contentSha256: string
      readonly kind: 'file'
      readonly mimeType: string
      readonly name: string
      readonly origin: AttachmentOrigin
      readonly path: string
      readonly sizeBytes: number
      readonly browserPreview?: PreparedAttachment['browserPreview']
      readonly browserAnnotationText?: string
    }

/** The attachment a HEIC file becomes, on the path the app wrote its own copy to. */
async function convertedHeicSnapshot(input: {
  readonly buffer: Buffer
  readonly origin: AttachmentOrigin
  readonly name: string
}) {
  const converted = await convertHeicToAttachmentImage({
    bytes: input.buffer,
    fileName: input.name,
  })
  return {
    storage: 'memory' as const,
    buffer: converted.bytes,
    kind: 'image' as const,
    mimeType: converted.mimeType,
    name: converted.fileName,
    origin: input.origin,
    path: await writeTempAttachment(converted.bytes, '.jpg', 'attachment'),
    sizeBytes: converted.bytes.byteLength,
  }
}

async function openVerifiedAttachmentHandle(
  filePath: string,
  allowedRoots: readonly string[] | undefined,
) {
  if (allowedRoots && !allowedRoots.some((root) => isPathInsideDirectory(root, filePath))) {
    throw new Error('Attachment path is outside the caller-authorized workspace.')
  }
  try {
    return await openGuardedFile(filePath)
  } catch (error) {
    if (allowedRoots && error instanceof Error && 'code' in error && error.code === 'ELOOP') {
      throw new Error('Attachment symbolic links are not accepted for scoped callers.', {
        cause: error,
      })
    }
    throw error
  }
}

async function readVerifiedSnapshot(input: {
  readonly handle: ProtectedFileHandle
  readonly canonicalPath: string
  readonly filePath: string
  readonly statsSize: number
  readonly origin: AttachmentOrigin
  readonly options: AttachmentReadOptions
}) {
  const { kind, maxBytes, mimeType } = attachmentReadPlan(input.canonicalPath)
  if (input.statsSize > maxBytes) throw attachmentSizeLimitError(input.filePath, maxBytes)
  await input.options.beforeRead?.(input.canonicalPath)
  const name = platformPath().basename(input.canonicalPath)

  if (kind === 'file') {
    const staged = await streamStageAttachmentFromHandle(
      input.handle,
      input.canonicalPath,
      maxBytes,
    )
    return {
      storage: 'staged-disk' as const,
      stagedFilePath: staged.stagedPath,
      contentSha256: staged.contentSha256,
      kind,
      mimeType,
      name,
      origin: input.origin,
      path: input.canonicalPath,
      sizeBytes: staged.sizeBytes,
    }
  }

  const buffer = await readBoundedAttachment(input.handle, input.canonicalPath, maxBytes)
  if (isHeicImageMimeType(mimeType)) {
    return await convertedHeicSnapshot({ buffer, origin: input.origin, name })
  }
  return {
    storage: 'memory' as const,
    buffer,
    kind,
    mimeType,
    name,
    origin: input.origin,
    path: input.canonicalPath,
    sizeBytes: buffer.byteLength,
  }
}

async function readAttachmentSnapshot(
  filePath: string,
  origin: AttachmentOrigin,
  allowedRoots: readonly string[] | undefined,
  options: AttachmentReadOptions,
  canonicalFolders: CanonicalFolders,
) {
  const handle = await openVerifiedAttachmentHandle(filePath, allowedRoots)
  try {
    const stats = await handle.status()
    if (stats.kind !== 'file') throw new Error(`Not a file: ${filePath}`)
    const { canonicalPath, sameFile } = await canonicalFileOf(filePath, stats, canonicalFolders)
    if (allowedRoots && !allowedRoots.some((root) => isPathInsideDirectory(root, canonicalPath))) {
      throw new Error('Attachment path is outside the caller-authorized workspace.')
    }
    if (!sameFile) throw new Error('Attachment source changed while it was being authorized.')
    return await readVerifiedSnapshot({
      handle,
      canonicalPath,
      filePath,
      statsSize: stats.size,
      origin,
      options,
    })
  } finally {
    await handle.close()
  }
}

async function extractAttachmentSnapshot(snapshot: AttachmentSnapshot) {
  if (snapshot.storage === 'staged-disk') {
    const result: PreparedAttachmentSnapshot = {
      id: globalThis.crypto.randomUUID(),
      kind: snapshot.kind,
      origin: snapshot.origin,
      ...(snapshot.browserPreview ? { browserPreview: snapshot.browserPreview } : {}),
      name: snapshot.name,
      path: snapshot.path,
      mimeType: snapshot.mimeType,
      sizeBytes: snapshot.sizeBytes,
      contentSha256: snapshot.contentSha256,
      immutableSourceBase64: '',
      stagedFilePath: snapshot.stagedFilePath,
      extractedText: snapshot.browserAnnotationText ?? '',
    }
    return result
  }
  const result: PreparedAttachmentSnapshot = {
    id: globalThis.crypto.randomUUID(),
    kind: snapshot.kind,
    origin: snapshot.origin,
    ...(snapshot.browserPreview ? { browserPreview: snapshot.browserPreview } : {}),
    name: snapshot.name,
    path: snapshot.path,
    mimeType: snapshot.mimeType,
    sizeBytes: snapshot.buffer.byteLength,
    contentSha256: sha256(snapshot.buffer, 'hex'),
    immutableSourceBase64: snapshot.buffer.toString('base64'),
    extractedText:
      snapshot.browserAnnotationText ??
      (await extractAttachmentText({
        kind: snapshot.kind,
        mimeType: snapshot.mimeType,
        buffer: snapshot.buffer,
        attachmentName: snapshot.name,
      })),
  }
  return result
}

interface AttachmentReadOptions {
  readonly beforeRead?: (filePath: string) => Promise<void>
  /** Kept for backward compatibility with local-attachments-v1 callers; copy-only files now work everywhere. */
  readonly forChat?: boolean
}

export async function prepareAttachmentFiles(
  input: AttachmentReadOptions & {
    readonly baseDirectory: string
    readonly entries: readonly AttachmentPreparationEntry[]
    readonly allowedRoots?: readonly string[]
  },
) {
  if (input.entries.length > ATTACHMENT.MAX_COUNT) {
    throw new Error(`A maximum of ${String(ATTACHMENT.MAX_COUNT)} attachments is supported.`)
  }
  const unique = normalizePreparationEntries(input.baseDirectory, input.entries)
  const roots = input.allowedRoots
    ? await assertCanonicalDirectoryRoots(input.allowedRoots, 'Profile attachment root')
    : undefined
  const canonicalFolders: CanonicalFolders = new Map()
  const stagedTempPaths: string[] = []
  try {
    const snapshots = await Promise.all(
      unique.map(async ({ path: entryPath, origin, ...browserContext }) => {
        const snapshot = await readAttachmentSnapshot(
          entryPath,
          origin,
          roots,
          input,
          canonicalFolders,
        )
        if (snapshot.storage === 'staged-disk') stagedTempPaths.push(snapshot.stagedFilePath)
        return { ...snapshot, ...browserContext }
      }),
    )
    const totalSize = snapshots.reduce(
      (sum, snapshot) =>
        countsTowardsDocumentTotal(snapshot.kind) ? sum + snapshot.sizeBytes : sum,
      0,
    )
    if (totalSize > ATTACHMENT.MAX_TOTAL_SIZE_BYTES) {
      throw new Error(
        `Total document size exceeds ${String(ATTACHMENT.MAX_TOTAL_SIZE_BYTES / (BYTES_PER_KIBIBYTE * BYTES_PER_KIBIBYTE))} MB.`,
      )
    }
    return await Promise.all(snapshots.map(extractAttachmentSnapshot))
  } catch (error) {
    await Promise.all(stagedTempPaths.map(removeStagedTempFile))
    throw error
  }
}
