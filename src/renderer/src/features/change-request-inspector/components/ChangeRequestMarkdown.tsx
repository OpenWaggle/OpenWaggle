import ReactMarkdown from 'react-markdown'
import { NonFetchingMarkdownImage } from '@/shared/lib/markdown-link-components'
import { safeMarkdownRehypePlugins, safeMarkdownUrlTransform } from '@/shared/lib/markdown-safety'
import { remarkGfmParse } from '@/shared/lib/remark-gfm-parse'
import { createSyntaxMarkdownComponents } from '@/shared/lib/syntax/markdown-components'

/*
 * A comment's text through the transcript's safe Markdown: sanitized HTML, allowed link schemes
 * only, and images named, never fetched, since anyone who can comment on the request wrote it.
 */
const COMPONENTS = createSyntaxMarkdownComponents({ img: NonFetchingMarkdownImage })
const REMARK_PLUGINS = [remarkGfmParse]

export function ChangeRequestMarkdown({ children }: { readonly children: string }) {
  return (
    <div className="prose min-w-0 text-sm text-text-secondary">
      <ReactMarkdown
        remarkPlugins={REMARK_PLUGINS}
        rehypePlugins={safeMarkdownRehypePlugins}
        urlTransform={safeMarkdownUrlTransform}
        components={COMPONENTS}
      >
        {children}
      </ReactMarkdown>
    </div>
  )
}
