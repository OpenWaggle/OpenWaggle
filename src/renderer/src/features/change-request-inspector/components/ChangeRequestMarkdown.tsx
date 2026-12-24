import ReactMarkdown from 'react-markdown'
import { safeMarkdownRehypePlugins, safeMarkdownUrlTransform } from '@/shared/lib/markdown-safety'
import { remarkGfmParse } from '@/shared/lib/remark-gfm-parse'
import { createSyntaxMarkdownComponents } from '@/shared/lib/syntax/markdown-components'
import type { MarkdownImages } from './inspector-markdown'
import { MarkdownAlertQuote, rehypeGithubAlerts } from './markdown-alerts'
import { ChangeRequestMarkdownImage, MarkdownImagesContext } from './markdown-image'

/*
 * A comment's text through the transcript's safe Markdown: sanitized HTML and allowed link schemes
 * only, since anyone who can comment on the request wrote it. Its `images` draw the images (the
 * tab bodies read them through the Host); without them, images are named, never fetched. GitHub's
 * alert quotes are drawn as callouts.
 */
const COMPONENTS = createSyntaxMarkdownComponents({
  img: ChangeRequestMarkdownImage,
  blockquote: MarkdownAlertQuote,
})
const REMARK_PLUGINS = [remarkGfmParse]
const REHYPE_PLUGINS = [...safeMarkdownRehypePlugins, rehypeGithubAlerts]

export function ChangeRequestMarkdown({
  children,
  images,
}: {
  readonly children: string
  readonly images?: MarkdownImages | null
}) {
  return (
    <div className="prose min-w-0 text-sm text-text-secondary">
      <MarkdownImagesContext value={images ?? null}>
        <ReactMarkdown
          remarkPlugins={REMARK_PLUGINS}
          rehypePlugins={REHYPE_PLUGINS}
          urlTransform={safeMarkdownUrlTransform}
          components={COMPONENTS}
        >
          {children}
        </ReactMarkdown>
      </MarkdownImagesContext>
    </div>
  )
}
