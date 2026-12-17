import { ATTACHMENT, BYTES_PER_KIBIBYTE } from '@shared/constants/resource-limits'
import type { AttachmentOrigin, PreparedAttachment } from '@shared/types/agent'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Option from 'effect/Option'
import { realPathAsStored } from '../adapters/filesystem/real-path-as-stored'
import { osPlatform } from '../adapters/platform/platform-info'
import {
  openGuardedFile,
  type ProtectedFileHandle,
  type ProtectedFileStatus,
} from '../adapters/protected-files/protected-files'
import { sha256 } from '../adapters/platform/hashing'
import { platformPath, runPlatformEffect } from '../platform/platform-services'
import { attachmentReadPlan, attachmentSizeLimitError } from './attachment-read-plan'
import { extractAttachmentText } from './attachment-text-extraction'
import {
  browserAttachmentMetadataJson,
  parseBrowserAttachmentMetadata,
} from './browser-attachment-metadata'
import { assertCanonicalDirectoryRoots } from './canonical-directory-roots'
import { convertHeicToAttachmentImage, isHeicImageMimeType } from './heic-image-conversion'
import { isPathInsideDirectory } from './project-path-validation'
import { writeTempAttachment } from './attachment-temp-directory'

export interface AttachmentPreparationEntry {
  readonly path: string
  readonly origin?: AttachmentOrigin
  readonly browserPreview?: PreparedAttachment['browserPreview']
  readonly browserAnnotationText?: string
}

/** Internal snapshot persisted by the Session Host; never exposed to renderer clients. */
export interface PreparedAttachmentSnapshot extends PreparedAttachment {
  readonly immutableSourceBase64: string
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

/** A folder's canonical path, and on macOS the names it stores, to spell a file in it as stored. */
interface CanonicalFolder {
  readonly path: string
  readonly names: readonly string[] | null
}

/** Canonical folders of one batch by folder, so attachments from one folder resolve it once. */
type CanonicalFolders = Map<string, Promise<CanonicalFolder>>

function canonicalFolderOf(folder: string) {
  return runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* realPathAsStored(folder)
      // A case-insensitive volume (macOS by default) finds a name in any case; list the stored one.
      const names =
        osPlatform() === 'darwin'
          ? yield* fs.readDirectory(path).pipe(Effect.orElseSucceed(() => null))
          : null
      const canonical: CanonicalFolder = { path, names }
      return canonical
    }),
  )
}

/** `name` as its folder stores it: itself, else the one entry that differs only in letter case. */
function storedName(names: readonly string[] | null, name: string) {
  if (names === null || names.includes(name)) return name
  const matches = names.filter((entry) => entry.toLowerCase() === name.toLowerCase())
  return matches.length === 1 ? (matches[0] ?? name) : name
}

/**
 * The canonical path of the attachment, spelled as the file system stores it, and whether the
 * file there is the one `opened` describes: the same device and inode. Its last name is not a
 * link (the guarded open refuses one), so it is its folder's canonical path and its stored name.
 */
async function canonicalFileOf(
  filePath: string,
  opened: ProtectedFileStatus,
  folders: CanonicalFolders,
) {
  const path = platformPath()
  const folder = path.dirname(filePath)
  const known = folders.get(folder) ?? canonicalFolderOf(folder)
  folders.set(folder, known)
  const canonicalFolder = await known
  const canonicalPath = path.join(
    canonicalFolder.path,
    storedName(canonicalFolder.names, path.basename(filePath)),
  )
  const linked = await runPlatformEffect(FileSystem.FileSystem.use((fs) => fs.stat(canonicalPath)))
  const sameFile =
    Number(linked.dev) === opened.device &&
    Option.match(linked.ino, {
      onNone: () => false,
      onSome: (inode) => Number(inode) === opened.inode,
    })
  return { canonicalPath, sameFile }
}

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

interface AttachmentSnapshot {
  readonly buffer: Buffer
  readonly kind: PreparedAttachment['kind']
  readonly mimeType: string
  readonly name: string
  readonly origin: AttachmentOrigin
  readonly path: string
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
    buffer: converted.bytes,
    kind: 'image' as const,
    mimeType: converted.mimeType,
    name: converted.fileName,
    origin: input.origin,
    path: await writeTempAttachment(converted.bytes, '.jpg', 'attachment'),
  }
}

async function readAttachmentSnapshot(
  filePath: string,
  origin: AttachmentOrigin,
  allowedRoots: readonly string[] | undefined,
  options: AttachmentReadOptions,
  canonicalFolders: CanonicalFolders,
) {
  if (allowedRoots && !allowedRoots.some((root) => isPathInsideDirectory(root, filePath))) {
    throw new Error('Attachment path is outside the caller-authorized workspace.')
  }
  let handle: ProtectedFileHandle
  try {
    handle = await openGuardedFile(filePath)
  } catch (error) {
    if (allowedRoots && error instanceof Error && 'code' in error && error.code === 'ELOOP') {
      throw new Error('Attachment symbolic links are not accepted for scoped callers.', {
        cause: error,
      })
    }
    throw error
  }
  try {
    const stats = await handle.status()
    if (stats.kind !== 'file') throw new Error(`Not a file: ${filePath}`)
    const { canonicalPath, sameFile } = await canonicalFileOf(filePath, stats, canonicalFolders)
    if (allowedRoots && !allowedRoots.some((root) => isPathInsideDirectory(root, canonicalPath))) {
      throw new Error('Attachment path is outside the caller-authorized workspace.')
    }
    if (!sameFile) {
      throw new Error('Attachment source changed while it was being authorized.')
    }
    const { kind, maxBytes, mimeType } = attachmentReadPlan(
      canonicalPath,
      filePath,
      options.forChat === true,
    )
    if (stats.size > maxBytes) throw attachmentSizeLimitError(filePath, maxBytes)
    await options.beforeRead?.(canonicalPath)
    const buffer = await readBoundedAttachment(handle, canonicalPath, maxBytes)
    const name = platformPath().basename(canonicalPath)

    // Nothing downstream has to know HEIC existed: Pi's decoder cannot read it (ADR 0068).
    if (isHeicImageMimeType(mimeType)) {
      return await convertedHeicSnapshot({ buffer, origin, name })
    }

    return {
      buffer,
      kind,
      mimeType,
      name,
      origin,
      path: canonicalPath,
    }
  } finally {
    await handle.close()
  }
}

async function extractAttachmentSnapshot(snapshot: AttachmentSnapshot) {
  return {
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
}

interface AttachmentReadOptions {
  readonly beforeRead?: (filePath: string) => Promise<void>
  /** For a Chat: a type the reader refuses becomes a copy-only `file` (ADR 0076). */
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
  const path = platformPath()
  const normalized = input.entries.map((entry) => {
    const metadata = browserAttachmentMetadataJson(entry.browserPreview)
    if (
      (metadata !== null || entry.browserAnnotationText !== undefined) &&
      entry.origin !== 'browser-preview'
    ) {
      throw new Error('Browser annotation context requires a browser-preview attachment.')
    }
    if (
      entry.browserAnnotationText !== undefined &&
      entry.browserAnnotationText.length > ATTACHMENT.MAX_EXTRACTED_TEXT_CHARS
    ) {
      throw new Error('Browser annotation context exceeds the attachment text limit.')
    }
    return {
      path: path.normalize(
        path.isAbsolute(entry.path) ? entry.path : path.resolve(input.baseDirectory, entry.path),
      ),
      origin: entry.origin ?? 'user-file',
      ...(metadata === null ? {} : { browserPreview: parseBrowserAttachmentMetadata(metadata) }),
      ...(entry.browserAnnotationText === undefined
        ? {}
        : { browserAnnotationText: entry.browserAnnotationText }),
    }
  })
  const unique = [...new Map(normalized.map((entry) => [JSON.stringify(entry), entry])).values()]
  const roots = input.allowedRoots
    ? await assertCanonicalDirectoryRoots(input.allowedRoots, 'Profile attachment root')
    : undefined
  const canonicalFolders: CanonicalFolders = new Map()
  const snapshots = await Promise.all(
    unique.map(async ({ path: entryPath, origin, ...browserContext }) => ({
      ...(await readAttachmentSnapshot(entryPath, origin, roots, input, canonicalFolders)),
      ...browserContext,
    })),
  )
  // Images are bounded one by one instead: Pi reduces each one for the model, so their sizes do
  // not add up to anything the app has to refuse (ADR 0068).
  const totalSize = snapshots.reduce(
    (sum, snapshot) => (snapshot.kind === 'image' ? sum : sum + snapshot.buffer.byteLength),
    0,
  )
  if (totalSize > ATTACHMENT.MAX_TOTAL_SIZE_BYTES) {
    throw new Error(
      `Total document size exceeds ${String(ATTACHMENT.MAX_TOTAL_SIZE_BYTES / (BYTES_PER_KIBIBYTE * BYTES_PER_KIBIBYTE))} MB.`,
    )
  }
  return await Promise.all(snapshots.map(extractAttachmentSnapshot))
}
