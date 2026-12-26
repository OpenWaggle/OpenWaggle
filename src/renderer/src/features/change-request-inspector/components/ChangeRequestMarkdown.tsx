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
 * A table reads by the width of its own box (`ScrollingMarkdownTable`), a size container: the box
 * already scrolls, so containing it changes no other layout (the prose wrapper as the container
 * would stop its children's margins collapsing through it). Each cell is at least 6rem wide and
 * never breaks a word.
 * - A box of 28rem or more (a wide detail): the table is as wide as its comment and wraps between
 *   words; inline code wraps only after a hyphen. It grows past the comment, and scrolls, only
 *   when its columns' minimums do not fit.
 * - A narrower box (a narrow detail, the inspector): wrapping would put each token on three or
 *   four lines, so inline code stays whole and the table takes the width its text wants, up to
 *   64rem, scrolling inside its box. The page never scrolls.
 */
const TABLE_CLASSES = [
  '[&_.markdown-table-scroll]:@container',
  '[&_th]:min-w-24 [&_td]:min-w-24 [&_th]:[overflow-wrap:normal] [&_td]:[overflow-wrap:normal]',
  '@max-md:[&_table]:w-max @max-md:[&_table]:max-w-5xl',
  '@max-md:[&_th_code]:whitespace-nowrap @max-md:[&_td_code]:whitespace-nowrap',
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
