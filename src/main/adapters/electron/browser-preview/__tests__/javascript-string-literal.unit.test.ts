import { describe, expect, it } from 'vitest'
import { decodeJavaScriptStringLiteral } from '../javascript-string-literal'

describe('decodeJavaScriptStringLiteral', () => {
  it.each([
    ['a plain single-quoted literal', "'plain'", 'plain'],
    ['a double-quoted literal', '"plain"', 'plain'],
    ['the empty literal', "''", ''],
    ['simple escapes', String.raw`'\b\f\n\r\t\v\\\'\"'`, '\b\f\n\r\t\v\\\'"'],
    ['a non-escape character', String.raw`'\q\$'`, 'q$'],
    ['a null escape', String.raw`'a\0b'`, 'a\0b'],
    ['hex and unicode escapes', String.raw`'\x41\u00e9\u{1F600}'`, 'Aé😀'],
    ['a line continuation', "'a\\\nb\\\r\nc'", 'abc'],
    ['an unescaped other quote', `'say "hi"'`, 'say "hi"'],
  ])('decodes %s', (_name, literal, expected) => {
    expect(decodeJavaScriptStringLiteral(literal)).toBe(expected)
  })

  it.each([
    ['an expression', `"a" + f()`],
    ['an unterminated literal', `'abc`],
    ['an escaped closing quote', String.raw`'abc\'`],
    ['a raw line break', "'a\nb'"],
    ['a legacy octal escape', String.raw`'\101'`],
    ['a digit after a null escape', String.raw`'\08'`],
    ['a short hex escape', String.raw`'\x4'`],
    ['a short unicode escape', String.raw`'\u00e'`],
    ['an out-of-range code point', String.raw`'\u{110000}'`],
    ['a template literal', '`a`'],
    ['two literals', `'a' 'b'`],
  ])('refuses %s', (_name, literal) => {
    expect(decodeJavaScriptStringLiteral(literal)).toBeNull()
  })
})
