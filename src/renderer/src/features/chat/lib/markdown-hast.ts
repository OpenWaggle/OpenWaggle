import rehypeSanitize from 'rehype-sanitize'
import remarkParse from 'remark-parse'
import remarkRehype from 'remark-rehype'
import { unified } from 'unified'
import { safeMarkdownSanitizeSchema } from '@/shared/lib/markdown-safety'
import { remarkGfmParse } from '@/shared/lib/remark-gfm-parse'
import { remarkSessionLinks } from './remark-session-links'

/** Markdown → sanitized HAST, with the plugins the transcript renders settled text with. */
const processor = unified()
  .use(remarkParse)
  .use(remarkGfmParse)
  .use(remarkSessionLinks)
  .use(remarkRehype)
  .use(rehypeSanitize, safeMarkdownSanitizeSchema)

export function parseMarkdownToHast(markdown: string) {
  return processor.runSync(processor.parse(markdown))
}
