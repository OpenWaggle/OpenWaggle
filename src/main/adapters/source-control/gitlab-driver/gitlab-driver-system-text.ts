/*
 * A system note's first line as plain text for the timeline. GitLab writes a title change in one
 * of two forms (SystemNotes::IssuablesService#change_title):
 * - 16.3 to 17.10, Markdown with inline-diff markers:
 *   `changed title from **Fix {-the-} bug** to **Fix {+a+} bug**`
 * - HTML from 17.11 (in a `<div>`; a `<p>` from 18.0), the titles escaped and the changed part in
 *   a span:
 *   `<p>changed title from <code class="idiff">Fix <span class="idiff left right deletion">the</span> bug</code> to …</p>`
 * Both become `changed title from "Fix the bug" to "Fix a bug"`. Any other note written as HTML
 * loses its tags, and one written as Markdown, as most still are in 19.6 ("marked this merge
 * request as **ready**", "changed target branch from `main` to `next`"), its bold and code marks.
 */

const MARKDOWN_TITLE = /^changed title from \*\*(?<from>.*)\*\* to \*\*(?<to>.*)\*\*$/u
const HTML_TITLE =
  /^<(?<tag>p|div)>changed title from <code class="idiff">(?<from>.*?)<\/code> to <code class="idiff">(?<to>.*?)<\/code><\/\k<tag>>$/u
const INLINE_DIFF_MARKER = /\{[+-]|[+-]\}/gu
const TAG = /<[^>]*>/gu
const BOLD = /\*\*(?<text>[^*]+)\*\*/gu
const CODE = /`(?<text>[^`]+)`/gu
const ENTITIES: ReadonlyMap<string, string> = new Map([
  ['&amp;', '&'],
  ['&lt;', '<'],
  ['&gt;', '>'],
  ['&quot;', '"'],
  ['&#39;', "'"],
  ['&#x27;', "'"],
])
const ENTITY = /&(?:amp|lt|gt|quot|#39|#x27);/gu

function fromHtml(text: string) {
  return text.replace(TAG, '').replace(ENTITY, (entity) => ENTITIES.get(entity) ?? entity)
}

function fromMarkdown(text: string) {
  return text.replace(BOLD, '$<text>').replace(CODE, '$<text>')
}

function renamed(from: string, to: string) {
  return `changed title from "${from}" to "${to}"`
}

/** The note's first line as the timeline shows it. */
export function systemLine(body: string) {
  const line = body.split('\n')[0]?.trim() ?? ''
  const html = HTML_TITLE.exec(line)?.groups
  if (html?.from !== undefined && html.to !== undefined) {
    return renamed(fromHtml(html.from), fromHtml(html.to))
  }
  const markdown = MARKDOWN_TITLE.exec(line)?.groups
  if (markdown?.from !== undefined && markdown.to !== undefined) {
    return renamed(
      markdown.from.replace(INLINE_DIFF_MARKER, ''),
      markdown.to.replace(INLINE_DIFF_MARKER, ''),
    )
  }
  return line.startsWith('<') ? fromHtml(line).trim() : fromMarkdown(line)
}
