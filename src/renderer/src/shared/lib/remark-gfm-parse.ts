import { gfmFromMarkdown } from 'mdast-util-gfm'
import { gfm } from 'micromark-extension-gfm'
import type {} from 'remark-parse'
import type { Processor } from 'unified'

/**
 * GitHub Flavored Markdown (autolink literals, footnotes, strikethrough, tables, task lists) for
 * parsing only. `remark-gfm` also registers the GFM serializers for `remark-stringify`, which
 * bundles `mdast-util-to-markdown` (~6 KB) into the chat surface although the app never writes
 * Markdown. The parse half is the same `micromark-extension-gfm` and `mdast-util-gfm` code.
 */
export function remarkGfmParse(this: Processor) {
  const data = this.data()
  data.micromarkExtensions = [...(data.micromarkExtensions ?? []), gfm()]
  data.fromMarkdownExtensions = [...(data.fromMarkdownExtensions ?? []), gfmFromMarkdown()]
}
