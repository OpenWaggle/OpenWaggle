import { describe, expect, it } from 'vitest'
import { utf8ByteLength } from '../utf8-byte-length'

describe('utf8ByteLength', () => {
  it.each([
    ['empty text', '', 0],
    ['ASCII', 'plain {"json": 1}', 17],
    ['two-byte letters', 'café', 5],
    ['three-byte characters', '漢字€', 9],
    ['a surrogate pair', '🐝', 4],
    ['a lone high surrogate', 'a\ud83dz', 5],
    ['a lone low surrogate', 'a\udc1dz', 5],
  ])('counts %s as UTF-8 bytes', (_name, text, bytes) => {
    expect(utf8ByteLength(text)).toBe(bytes)
  })
})
