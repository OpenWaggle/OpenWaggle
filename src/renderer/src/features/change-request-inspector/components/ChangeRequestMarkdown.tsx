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
 * A table is as wide as its comment (`.prose table` is `width: 100%`) and its text wraps between
 * words, never inside one: a cell does not break a word to fit, and inline code wraps only where
 * the browser may break it (after a hyphen). Each cell is at least 6rem wide, so a narrow detail
 * does not crush a column to a word a line. When the columns' minimums do not fit, the automatic
 * table layout makes the table wider than the comment and it scrolls inside its own box
 * (`ScrollingMarkdownTable`), never the page.
 */
const TABLE_CLASSES =
  '[&_th]:min-w-24 [&_td]:min-w-24 [&_th]:[overflow-wrap:normal] [&_td]:[overflow-wrap:normal]'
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
