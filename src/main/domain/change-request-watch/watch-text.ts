/*
 * Text others write that the Host's message shows. A single-line field (a check's name and URL,
 * a comment's author, path and URL, the request's title) has each line break and control
 * character turned into a space and is cut to a length a name or a link needs, so it cannot start
 * a line of its own. A comment is quoted line by line, on every line break a reader may honour.
 */

/** The most characters of a name, a path or a title the message shows. */
const MAX_FIELD_CHARS = 200
/** The most characters of a URL the message shows. */
const MAX_URL_CHARS = 500

/** Control characters (line feeds and carriage returns among them) and Unicode line breaks. */
const LINE_BREAKS = /[\p{Cc}\u2028\u2029]+/gu

/** `text` on one line, cut to `max` characters. */
export function oneLine(text: string, max = MAX_FIELD_CHARS) {
  const flat = text.replace(LINE_BREAKS, ' ')
  return flat.length > max ? `${flat.slice(0, max)}...` : flat
}

/** A field on one line, or null. */
export function oneLineOrNull(text: string | null) {
  return text === null ? null : oneLine(text)
}

/** A URL on one line, or null. */
export function oneLineUrl(url: string | null) {
  return url === null ? null : oneLine(url, MAX_URL_CHARS)
}

/** Every line break a reader may honour, so no line of a comment escapes its `> ` prefix. */
const QUOTED_LINE_BREAK = /\r\n|[\n\r\u2028\u2029\u0085]/u

/** `text` quoted as a Markdown block, each line indented under its item. */
export function quoted(text: string) {
  return text
    .trim()
    .split(QUOTED_LINE_BREAK)
    .map((line) => `  > ${line}`)
    .join('\n')
}
