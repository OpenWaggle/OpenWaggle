const SIMPLE_ESCAPES = new Map([
  ['b', '\b'],
  ['f', '\f'],
  ['n', '\n'],
  ['r', '\r'],
  ['t', '\t'],
  ['v', '\v'],
])
const LINE_TERMINATORS = new Set(['\n', '\r', '\u2028', '\u2029'])
const HEX_DIGITS = /^[0-9a-fA-F]+$/u
const HEX_RADIX = 16
const HEX_ESCAPE_DIGITS = 2
const UNICODE_ESCAPE_DIGITS = 4
const MAX_CODE_POINT = 0x10_ff_ff
const DECIMAL_DIGIT = /^[0-9]$/u
const CRLF_LENGTH = 2
/** `\u{` before the code point's digits. */
const CODE_POINT_ESCAPE_PREFIX_LENGTH = 2

function hexValue(digits: string, length: number) {
  return digits.length === length && HEX_DIGITS.test(digits)
    ? Number.parseInt(digits, HEX_RADIX)
    : null
}

/** Decodes the escape after the backslash at `index - 1`; null for one a strict-mode literal refuses. */
function decodeEscape(literal: string, index: number) {
  const character = literal[index]
  if (character === undefined) return null
  if (character === '\r' && literal[index + 1] === '\n') return { text: '', length: CRLF_LENGTH }
  if (LINE_TERMINATORS.has(character)) return { text: '', length: 1 }
  const simple = SIMPLE_ESCAPES.get(character)
  if (simple !== undefined) return { text: simple, length: 1 }
  if (character === '0') {
    return DECIMAL_DIGIT.test(literal[index + 1] ?? '') ? null : { text: '\0', length: 1 }
  }
  if (DECIMAL_DIGIT.test(character)) return null
  if (character === 'x') {
    const value = hexValue(
      literal.slice(index + 1, index + 1 + HEX_ESCAPE_DIGITS),
      HEX_ESCAPE_DIGITS,
    )
    return value === null
      ? null
      : { text: String.fromCharCode(value), length: 1 + HEX_ESCAPE_DIGITS }
  }
  if (character === 'u') return decodeUnicodeEscape(literal, index)
  return { text: character, length: 1 }
}

function decodeUnicodeEscape(literal: string, index: number) {
  if (literal[index + 1] === '{') {
    const digitsStart = index + CODE_POINT_ESCAPE_PREFIX_LENGTH
    const close = literal.indexOf('}', digitsStart)
    if (close < 0) return null
    const digits = literal.slice(digitsStart, close)
    const value = HEX_DIGITS.test(digits) ? Number.parseInt(digits, HEX_RADIX) : null
    if (value === null || value > MAX_CODE_POINT) return null
    return { text: String.fromCodePoint(value), length: close - index + 1 }
  }
  const value = hexValue(
    literal.slice(index + 1, index + 1 + UNICODE_ESCAPE_DIGITS),
    UNICODE_ESCAPE_DIGITS,
  )
  return value === null
    ? null
    : { text: String.fromCharCode(value), length: 1 + UNICODE_ESCAPE_DIGITS }
}

/**
 * The value of `literal` when it is exactly one single- or double-quoted JavaScript string literal,
 * as strict-mode JavaScript reads it; null otherwise. Reads it as data: nothing is evaluated, so
 * text that is not just a string literal (`'a' + f()`) is refused rather than run.
 */
export function decodeJavaScriptStringLiteral(literal: string) {
  const quote = literal[0]
  if ((quote !== "'" && quote !== '"') || literal.length <= 1 || !literal.endsWith(quote)) {
    return null
  }
  const parts: string[] = []
  const end = literal.length - 1
  let index = 1
  let runStart = 1
  while (index < end) {
    const character = literal[index]
    if (character === quote || character === '\n' || character === '\r') return null
    if (character !== '\\') {
      index += 1
      continue
    }
    parts.push(literal.slice(runStart, index))
    const escape = decodeEscape(literal, index + 1)
    if (escape === null || index + 1 + escape.length > end) return null
    parts.push(escape.text)
    index += 1 + escape.length
    runStart = index
  }
  parts.push(literal.slice(runStart, end))
  return parts.join('')
}
