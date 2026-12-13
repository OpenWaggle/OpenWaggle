/**
 * V8 keeps a script's source for as long as the script lives, to compile its functions when they
 * are first called. It stores a string one byte a character only while every character is
 * Latin-1 (up to U+00FF); one character above that and the whole string is two bytes a character.
 * The main bundle is 16 million characters that the desktop app, the Session Host and every CLI
 * command load, so one such character costs each of them 16 MB, and a cached load 14 ms.
 *
 * The build writes the main bundle and its lazy modules in ASCII (`output.charset`), which escapes
 * such characters in strings, regular expressions and plain templates. It cannot escape one in a
 * tagged template, where the raw text is what the tag receives, so those are written in the
 * source: this check finds them.
 */
const LATIN_1_END = 0xff
const CONTEXT_BEFORE = 60
const CONTEXT_AFTER = 40
const HEX = 16
const CODE_POINT_DIGITS = 4

function wideCharacterOffsets(source: string) {
  const offsets: number[] = []
  for (let index = 0; index < source.length; index += 1) {
    if (source.charCodeAt(index) > LATIN_1_END) offsets.push(index)
  }
  return offsets
}

/** One failure line for a file of `out/main` that holds a character above U+00FF, else none. */
export function wideCharacterFailures(file: string, source: string) {
  const offsets = wideCharacterOffsets(source)
  const [first] = offsets
  if (first === undefined) return []
  const code = source.charCodeAt(first).toString(HEX).toUpperCase().padStart(CODE_POINT_DIGITS, '0')
  const context = source.slice(Math.max(0, first - CONTEXT_BEFORE), first + CONTEXT_AFTER)
  const count = offsets.length === 1 ? '1 character' : `${String(offsets.length)} characters`
  return [
    `out/main/${file} holds ${count} above U+00FF, the first U+${code} at offset ${String(first)}: ${JSON.stringify(context)}. ` +
      'V8 then keeps the whole file two bytes a character in every process that loads it. The build escapes ' +
      'these everywhere but in a tagged template: there, pass the text as a value (`${ELLIPSIS}` in an sql ' +
      'template) or write the escape the consumer reads (`\\u2019` in a String.raw regular expression source).',
  ]
}
