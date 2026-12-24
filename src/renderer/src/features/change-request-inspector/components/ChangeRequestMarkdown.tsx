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
/*
 * A table keeps readable columns in a narrow detail. It is as wide as its text wants, up to 64rem,
 * and never narrower than the comment; each cell is at least 10rem wide and breaks only between
 * words, and inline code (a token, a path) stays on one line. A table wider than the comment
 * scrolls inside its own box (`ScrollingMarkdownTable`), never the page.
 */
const TABLE_CLASSES = [
  '[&_table]:w-max [&_table]:min-w-full [&_table]:max-w-5xl',
  '[&_th]:min-w-40 [&_td]:min-w-40',
  '[&_th]:[overflow-wrap:normal] [&_td]:[overflow-wrap:normal]',
  '[&_th_code]:whitespace-nowrap [&_td_code]:whitespace-nowrap',
].join(' ')
const REHYPE_PLUGINS = [...safeMarkdownRehypePlugins, rehypeGithubAlerts]

export function ChangeRequestMarkdown({
  children,
  images,
}: {
  readonly children: string
  readonly images?: MarkdownImages | null
}) {
  return (
    <div className={`prose min-w-0 text-sm text-text-secondary ${TABLE_CLASSES}`}>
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
