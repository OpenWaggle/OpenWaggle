import { match } from '@diegogbrisa/ts-match'
import { ATTACHMENT, BYTES_PER_KIBIBYTE } from '@shared/constants/resource-limits'
import type { AttachmentOrigin, PreparedAttachment } from '@shared/types/agent'
import { attachmentMaxSizeBytes } from '@shared/utils/attachment-limits'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Option from 'effect/Option'
import { realPathAsStored } from '../adapters/filesystem/real-path-as-stored'
import { osPlatform } from '../adapters/platform/platform-info'
import type {
  ProtectedFileHandle,
  ProtectedFileStatus,
} from '../adapters/protected-files/protected-files'
import { platformPath, runPlatformEffect } from '../platform/platform-services'
import { DOCX_MIME_TYPE, ODT_MIME_TYPE, RTF_MIME_TYPE } from './attachment-text-extraction'
import {
  browserAttachmentMetadataJson,
  parseBrowserAttachmentMetadata,
} from './browser-attachment-metadata'

export interface AttachmentPreparationEntry {
  readonly path: string
  readonly origin?: AttachmentOrigin
  readonly browserPreview?: PreparedAttachment['browserPreview']
  readonly browserAnnotationText?: string
}

export function normalizePreparationEntries(
  baseDirectory: string,
  entries: readonly AttachmentPreparationEntry[],
) {
  const path = platformPath()
  const normalized = entries.map((entry) => {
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
        path.isAbsolute(entry.path) ? entry.path : path.resolve(baseDirectory, entry.path),
      ),
      origin: entry.origin ?? 'user-file',
      ...(metadata === null ? {} : { browserPreview: parseBrowserAttachmentMetadata(metadata) }),
      ...(entry.browserAnnotationText === undefined
        ? {}
        : { browserAnnotationText: entry.browserAnnotationText }),
    }
  })
  return [...new Map(normalized.map((entry) => [JSON.stringify(entry), entry])).values()]
}

/** A folder's canonical path, and on macOS the names it stores, to spell a file in it as stored. */
interface CanonicalFolder {
  readonly path: string
  readonly names: readonly string[] | null
}

/** Canonical folders of one batch by folder, so attachments from one folder resolve it once. */
export type CanonicalFolders = Map<string, Promise<CanonicalFolder>>

function canonicalFolderOf(folder: string) {
  return runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* realPathAsStored(folder)
      const names =
        osPlatform() === 'darwin'
          ? yield* fs.readDirectory(path).pipe(Effect.orElseSucceed(() => null))
          : null
      const canonical: CanonicalFolder = { path, names }
      return canonical
    }),
  )
}

function storedName(names: readonly string[] | null, name: string) {
  if (names === null || names.includes(name)) return name
  const matches = names.filter((entry) => entry.toLowerCase() === name.toLowerCase())
  return matches.length === 1 ? (matches[0] ?? name) : name
}

/**
 * The canonical path of the attachment, spelled as the file system stores it, and whether the
 * file there is the one `opened` describes: the same device and inode.
 */
export async function canonicalFileOf(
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

const ATTACHMENT_READ_CHUNK_BYTES = 64 * BYTES_PER_KIBIBYTE

/** Chunked, so the memory held is the file read, not `maxBytes` per attachment (ADR 0068). */
export async function readBoundedAttachment(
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

export function attachmentSizeLimitError(filePath: string, maxBytes: number) {
  return new Error(
    `Attachment exceeds ${String(maxBytes / (BYTES_PER_KIBIBYTE * BYTES_PER_KIBIBYTE))} MB: ${platformPath().basename(filePath)}`,
  )
}

function resolveAttachmentKind(mimeType: string) {
  if (mimeType === 'application/pdf') return 'pdf' as const
  if (mimeType.startsWith('image/')) return 'image' as const
  if (mimeType.startsWith('video/')) return 'file' as const
  return 'text' as const
}

function guessMimeType(filePath: string) {
  return match(platformPath().extname(filePath).toLowerCase())
    .with('.pdf', () => 'application/pdf')
    .with('.png', () => 'image/png')
    .with('.jpg', '.jpeg', () => 'image/jpeg')
    .with('.webp', () => 'image/webp')
    .with('.gif', () => 'image/gif')
    .with('.heic', '.heif', () => 'image/heic')
    .with('.bmp', () => 'image/bmp')
    .with('.svg', () => 'image/svg+xml')
    .with('.mp4', '.m4v', () => 'video/mp4')
    .with('.webm', () => 'video/webm')
    .with('.mov', () => 'video/quicktime')
    .with('.mkv', () => 'video/x-matroska')
    .with('.avi', () => 'video/x-msvideo')
    .with('.ogv', () => 'video/ogg')
    .with('.md', () => 'text/markdown')
    .with('.json', () => 'application/json')
    .with('.yaml', '.yml', () => 'application/yaml')
    .with('.xml', () => 'application/xml')
    .with('.csv', () => 'text/csv')
    .with('.docx', () => DOCX_MIME_TYPE)
    .with('.rtf', () => RTF_MIME_TYPE)
    .with('.odt', () => ODT_MIME_TYPE)
    .with(
      '.log',
      '.ts',
      '.tsx',
      '.js',
      '.jsx',
      '.mjs',
      '.cjs',
      '.py',
      '.java',
      '.go',
      '.rs',
      '.swift',
      '.kt',
      '.css',
      '.scss',
      '.sass',
      '.less',
      '.html',
      '.htm',
      '.txt',
      () => 'text/plain',
    )
    .otherwise(() => null)
}

/** What a file of an unrecognized type is typed as when stored as a copy-only attachment. */
const COPY_ONLY_MIME_TYPE = 'application/octet-stream'

/**
 * The kind, read limit and MIME type an authorized attachment path is read under. Both project
 * Sessions and Chats accept any file type: videos and unrecognized files become copy-only `file`
 * attachments streamed to disk rather than read into inline text (ADR 0076 amendment).
 */
export function attachmentReadPlan(canonicalPath: string) {
  const mimeType = guessMimeType(canonicalPath)
  if (!mimeType) {
    return {
      kind: 'file' as const,
      maxBytes: attachmentMaxSizeBytes('file'),
      mimeType: COPY_ONLY_MIME_TYPE,
    }
  }
  const kind = resolveAttachmentKind(mimeType)
  return { kind, maxBytes: attachmentMaxSizeBytes(kind), mimeType }
}
