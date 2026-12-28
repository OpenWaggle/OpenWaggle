import { parseMarkdownFileLink } from '@shared/utils/markdown-file-links'
import rehypeSanitize from 'rehype-sanitize'
import remarkParse from 'remark-parse'
import remarkRehype from 'remark-rehype'
import { unified } from 'unified'
import { remarkGfmParse } from '@/shared/lib/remark-gfm-parse'
import { chatMarkdownSanitizeSchema, remarkChatFileLinks } from './chat-markdown-safety'
import { remarkSessionLinks } from './remark-session-links'

/** Markdown → sanitized HAST, with the plugins the transcript renders settled text with. */
const processor = unified()
  .use(remarkParse)
  .use(remarkGfmParse)
  .use(remarkSessionLinks)
  .use(remarkChatFileLinks)
  .use(remarkRehype)
  .use(rehypeSanitize, chatMarkdownSanitizeSchema)

interface MdastNode {
  readonly type: string
  readonly url?: string
  readonly identifier?: string
  readonly children?: readonly MdastNode[]
}

function collectDefinitionUrls(node: MdastNode, definitions: Map<string, string>) {
  if (
    node.type === 'definition' &&
    typeof node.identifier === 'string' &&
    typeof node.url === 'string' &&
    !definitions.has(node.identifier)
  ) {
    definitions.set(node.identifier, node.url)
  }
  if (!node.children) return
  for (const child of node.children) collectDefinitionUrls(child, definitions)
}

function resolveNodeHref(node: MdastNode, definitions: ReadonlyMap<string, string>) {
  if (node.type === 'link' && typeof node.url === 'string') return node.url
  if (node.type === 'linkReference' && typeof node.identifier === 'string') {
    return definitions.get(node.identifier)
  }
  return undefined
}

function collectFileLinkPaths(
  node: MdastNode,
  definitions: ReadonlyMap<string, string>,
  paths: string[],
) {
  const rawHref = resolveNodeHref(node, definitions)
  if (rawHref !== undefined) {
    const parsed = parseMarkdownFileLink(rawHref)
    if (parsed) paths.push(parsed.path)
  }
  if (!node.children) return
  for (const child of node.children) collectFileLinkPaths(child, definitions, paths)
}

export function parseMarkdownToHast(markdown: string) {
  return processor.runSync(processor.parse(markdown))
}

/**
 * Extracts file-link paths using the same remark/GFM parser as the chat renderer, so inline links,
 * reference definitions (including inside blockquotes and list items), and code exclusions match.
 */
export function extractMarkdownFileLinkPaths(markdown: string) {
  if (!markdown.includes('[') && !markdown.includes('file://')) return []
  const tree: MdastNode = processor.parse(markdown)
  const definitions = new Map<string, string>()
  collectDefinitionUrls(tree, definitions)
  const paths: string[] = []
  collectFileLinkPaths(tree, definitions, paths)
  return paths
}
