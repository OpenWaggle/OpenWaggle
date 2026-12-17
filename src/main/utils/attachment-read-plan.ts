import { match } from '@diegogbrisa/ts-match'
import { ATTACHMENT, BYTES_PER_KIBIBYTE } from '@shared/constants/resource-limits'
import type { PreparedAttachment } from '@shared/types/agent'
import { platformPath } from '../platform/platform-services'
import { DOCX_MIME_TYPE, ODT_MIME_TYPE, RTF_MIME_TYPE } from './attachment-text-extraction'

function attachmentLimitBytes(kind: PreparedAttachment['kind']) {
  return kind === 'image' ? ATTACHMENT.MAX_IMAGE_SIZE_BYTES : ATTACHMENT.MAX_SIZE_BYTES
}

export function attachmentSizeLimitError(filePath: string, maxBytes: number) {
  return new Error(
    `Attachment exceeds ${String(maxBytes / (BYTES_PER_KIBIBYTE * BYTES_PER_KIBIBYTE))} MB: ${platformPath().basename(filePath)}`,
  )
}

function resolveAttachmentKind(mimeType: string) {
  if (mimeType === 'application/pdf') return 'pdf' as const
  if (mimeType.startsWith('image/')) return 'image' as const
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

/** What a file of a type the reader refuses is typed as when a Chat takes it as a copy only. */
const COPY_ONLY_MIME_TYPE = 'application/octet-stream'

/**
 * The kind, read limit and MIME type an authorized attachment path is read under. A Chat takes a
 * type the reader refuses as a `file`, held to the limit of the documents it does read (ADR 0076).
 */
export function attachmentReadPlan(canonicalPath: string, requestedPath: string, forChat: boolean) {
  const mimeType = guessMimeType(canonicalPath)
  if (!mimeType && forChat) {
    return {
      kind: 'file' as const,
      maxBytes: ATTACHMENT.MAX_SIZE_BYTES,
      mimeType: COPY_ONLY_MIME_TYPE,
    }
  }
  if (!mimeType) {
    throw new Error(
      `Unsupported attachment type: ${platformPath().basename(requestedPath)}. Supported: text files, images (PNG, JPEG, WebP, GIF, HEIC, HEIF), and PDFs.`,
    )
  }
  const kind = resolveAttachmentKind(mimeType)
  return { kind, maxBytes: attachmentLimitBytes(kind), mimeType }
}
