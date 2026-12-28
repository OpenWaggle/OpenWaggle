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

export function parseMarkdownToHast(markdown: string) {
  return processor.runSync(processor.parse(markdown))
}
