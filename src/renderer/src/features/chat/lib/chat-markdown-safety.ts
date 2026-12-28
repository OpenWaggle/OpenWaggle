import { parseMarkdownFileLink } from '@shared/utils/markdown-file-links'
import type { UrlTransform } from 'react-markdown'
import rehypeSanitize, { type Options as SanitizeSchema } from 'rehype-sanitize'
import {
  isAllowedMarkdownUrl,
  type RehypePlugins,
  safeMarkdownSanitizeSchema,
} from '@/shared/lib/markdown-safety'

/** The mdast shape read by the Windows drive-link normalizer; remark types are not a direct dep. */
interface MarkdownNode {
  type: string
  url?: string
  children?: MarkdownNode[]
}

const WINDOWS_DRIVE_LINK_PATTERN = /^[A-Za-z]:[\\/]/u

/**
 * Conversation Markdown adds `file:` only so file links such as `[ready.ts](file:///repo/ready.ts)`
 * survive sanitization and reach `ChatMarkdownLink`, which opens workspace files in the Files panel
 * and prevents raw `file:` navigation. Untrusted PR/MR comments keep `safeMarkdownSanitizeSchema`.
 */
export const chatMarkdownSanitizeSchema: SanitizeSchema = {
  ...safeMarkdownSanitizeSchema,
  protocols: {
    ...safeMarkdownSanitizeSchema.protocols,
    href: [...(safeMarkdownSanitizeSchema.protocols?.href ?? []), 'file'],
  },
}

export const chatMarkdownRehypePlugins: RehypePlugins = [
  [rehypeSanitize, chatMarkdownSanitizeSchema],
]

export function isAllowedChatMarkdownUrl(rawUrl: string) {
  return isAllowedMarkdownUrl(rawUrl) || parseMarkdownFileLink(rawUrl) !== null
}

export const chatMarkdownUrlTransform: UrlTransform = (url) => {
  const trimmedUrl = url.trim()
  if (!isAllowedChatMarkdownUrl(trimmedUrl)) return undefined
  return trimmedUrl
}

function normalizeWindowsDriveUrls(node: MarkdownNode) {
  if (
    (node.type === 'link' || node.type === 'definition') &&
    typeof node.url === 'string' &&
    WINDOWS_DRIVE_LINK_PATTERN.test(node.url.trim())
  ) {
    // rehype-sanitize reads a leading `C:` as an unknown URL scheme; rewrite to `file:///C:/...`.
    node.url = `file:///${node.url.trim().replaceAll('\\', '/')}`
  }
  if (!node.children) return
  for (const child of node.children) normalizeWindowsDriveUrls(child)
}

/** Preserves Windows drive-letter file links across `rehype-sanitize`. */
export function remarkChatFileLinks() {
  return (tree: MarkdownNode) => {
    normalizeWindowsDriveUrls(tree)
  }
}
