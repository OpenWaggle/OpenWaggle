/**
 * Markdown the preview reads: three clamped lines show far less, and a streaming reply is long.
 */
const PREVIEW_SOURCE_CHARACTERS = 600
const HIGH_SURROGATE_FIRST = 0xd800
const HIGH_SURROGATE_LAST = 0xdbff

const FENCE_LINE = /^\s*(?:```|~~~)[^\n]*$/gmu
const IMAGE = /!\[(?<alt>[^\]]*)\]\([^)]*\)/gu
const LINK = /\[(?<text>[^\]]+)\]\([^)]*\)/gu
/** Heading, quote, bullet and ordered-list markers at the start of a line. */
const BLOCK_MARKER = /^\s*(?:#{1,6}|>|[-*+]|\d+[.)])\s+/gmu
const STRONG_OR_CODE = /\*\*|__|~~|`/gu
/** A lone `*` or `_` that opens or closes a word, never one inside `snake_case` or `2 * 3`. */
const EMPHASIS = /(?<![\w*])[*_](?=[^\s*_])|(?<=[^\s*_])[*_](?![\w*])/gu
const WHITESPACE = /\s+/gu

function previewSource(text: string) {
  if (text.length <= PREVIEW_SOURCE_CHARACTERS) return text
  const last = text.charCodeAt(PREVIEW_SOURCE_CHARACTERS - 1)
  // Never end on half of a surrogate pair.
  const cutsPair = last >= HIGH_SURROGATE_FIRST && last <= HIGH_SURROGATE_LAST
  return text.slice(0, cutsPair ? PREVIEW_SOURCE_CHARACTERS - 1 : PREVIEW_SOURCE_CHARACTERS)
}

/**
 * The start of a Markdown message as one line of the text it renders, for the prompt rail's
 * preview (ADR 0075). It strips the common marks with regular expressions rather than parsing:
 * the preview is a hint, and a parser would cost the rail more code than the rail itself.
 */
export function plainPreview(markdown: string) {
  return previewSource(markdown)
    .replace(FENCE_LINE, '')
    .replace(IMAGE, '$<alt>')
    .replace(LINK, '$<text>')
    .replace(BLOCK_MARKER, '')
    .replace(STRONG_OR_CODE, '')
    .replace(EMPHASIS, '')
    .replace(WHITESPACE, ' ')
    .trim()
}
