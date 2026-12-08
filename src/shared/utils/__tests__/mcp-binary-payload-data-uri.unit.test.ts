import { describe, expect, it } from 'vitest'
import { replaceMcpBinaryPayloads } from '../mcp-binary-payload'

/** What the text keeps of a data URI the sanitizer removed. */
function omitted(mimeType: string, dataUri: string) {
  return `[${mimeType} data URI omitted: ${String(dataUri.length)} characters]`
}

const LINE = 'aB3+'.repeat(19)

/** The regular expression #604 replaced, kept to check the parse against on short texts. */
const FORMER_DATA_URI_PATTERN =
  /data:([a-z]+\/[a-z0-9.+-]+)(?:;[a-z0-9=.-]+)*;base64,[A-Za-z0-9+/_-]+(?:\r?\n[A-Za-z0-9+/_-]{16,}(?=={0,2}(?:\r?\n|$)))*={0,2}/gi

function formerReplacement(text: string) {
  return text.replace(FORMER_DATA_URI_PATTERN, (dataUri, mimeType: string) =>
    omitted(mimeType.toLowerCase(), dataUri),
  )
}

/** A seeded generator, so a failing text can be found again. */
function seededRandom(seed: number) {
  let state = seed
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648
    return state / 2_147_483_648
  }
}

/** Pieces of text a generated case is made of, some of them pieces of a data URI. */
const PIECES = [
  'data:',
  'DATA:',
  'image',
  '/',
  'png',
  'svg+xml',
  ';',
  'base64',
  'BASE64',
  ',',
  'charset=utf-8',
  'A',
  'aB3_',
  '=',
  '==',
  '\n',
  '\r\n',
  '\r',
  ' ',
  'x',
  'aB3+aB3+aB3+aB3+',
  ':',
  '.',
]
/** Headers a generated case often starts its body with, so many cases have a URI to remove. */
const HEADERS = [
  'data:image/png;base64,',
  'DATA:Image/PNG;Base64,',
  'data:text/plain;charset=utf-8;base64,',
  'data:image/svg+xml;base64;base64,',
  'data:image/png;base64;x,',
  'data:image/png,',
]

function generatedText(random: () => number) {
  const pieces = (count: number) =>
    Array.from({ length: count }, () => PIECES[Math.floor(random() * PIECES.length)] ?? '').join('')
  const header = random() < 0.7 ? (HEADERS[Math.floor(random() * HEADERS.length)] ?? '') : ''
  return `${pieces(Math.floor(random() * 4))}${header}${pieces(Math.floor(random() * 20))}`
}

/**
 * Which data URIs are removed, and exactly how far each reaches. These are the forms the former
 * regular expression accepted and refused (#604), pinned before it was replaced by a linear parse.
 */
describe('data URIs in MCP text', () => {
  it.each([
    ['a plain image', 'data:image/png;base64,iVBORw0K', 'image/png'],
    ['upper-case scheme, type and flag', 'DATA:IMAGE/PNG;BASE64,iVBORw0K', 'image/png'],
    ['a subtype with dots, plus and dashes', 'data:image/svg+xml;base64,PHN2Zz4=', 'image/svg+xml'],
    ['a subtype with digits', 'data:audio/mp4.v2-x;base64,AAAA', 'audio/mp4.v2-x'],
    ['parameters before the flag', 'data:text/plain;charset=utf-8;v=1.0;base64,SGk=', 'text/plain'],
    ['a parameter named base64', 'data:image/png;base64;base64,AAAA', 'image/png'],
    [
      'base64url characters',
      'data:application/octet-stream;base64,aB3_-9Zz',
      'application/octet-stream',
    ],
    ['one padding character', 'data:image/png;base64,AAA=', 'image/png'],
    ['two padding characters', 'data:image/png;base64,AA==', 'image/png'],
    ['a one-character body', 'data:image/png;base64,A', 'image/png'],
  ])('removes %s', (_name, dataUri, mimeType) => {
    expect(replaceMcpBinaryPayloads(`see ${dataUri} now`)).toBe(
      `see ${omitted(mimeType, dataUri)} now`,
    )
  })

  it('keeps no more than two padding characters', () => {
    const dataUri = 'data:image/png;base64,AA=='
    expect(replaceMcpBinaryPayloads(`${dataUri}=x`)).toBe(`${omitted('image/png', dataUri)}=x`)
  })

  it('removes a URI that starts inside a word', () => {
    expect(replaceMcpBinaryPayloads('xdata:image/png;base64,AAAA')).toBe(
      `x${omitted('image/png', 'data:image/png;base64,AAAA')}`,
    )
  })

  it.each([
    ['an empty body', 'data:image/png;base64, then prose'],
    ['a body of padding only', 'data:image/png;base64,=='],
    ['no base64 flag', 'data:image/png,AAAA'],
    ['a flag that is not the last parameter', 'data:image/png;base64;x=1,AAAA'],
    ['an empty parameter', 'data:image/png;;base64,AAAA'],
    ['a parameter with a space', 'data:text/plain;charset utf-8;base64,AAAA'],
    ['a type with a digit', 'data:image2/png;base64,AAAA'],
    ['no subtype', 'data:image/;base64,AAAA'],
    ['no type', 'data:/png;base64,AAAA'],
    ['a non-ASCII letter in the type', 'data:ımage/png;base64,AAAA'],
  ])('keeps text with %s', (_name, text) => {
    expect(replaceMcpBinaryPayloads(text)).toBe(text)
  })

  it('removes every URI in the text, and a later one after a refused one', () => {
    const first = 'data:image/png;base64,AAAA'
    const second = 'data:image/gif;base64,R0lG'
    expect(replaceMcpBinaryPayloads(`${first} and data:x/y, then ${second}.`)).toBe(
      `${omitted('image/png', first)} and data:x/y, then ${omitted('image/gif', second)}.`,
    )
  })

  it('follows wrapped lines of at least 16 characters, with LF or CRLF', () => {
    const lf = `data:image/png;base64,${LINE}\n${LINE}\n${LINE}=`
    const crlf = `data:image/png;base64,${LINE}\r\n${LINE}\r\n${LINE}`
    expect(replaceMcpBinaryPayloads(`${lf}\nprose`)).toBe(`${omitted('image/png', lf)}\nprose`)
    expect(replaceMcpBinaryPayloads(`${crlf}\r\nprose`)).toBe(
      `${omitted('image/png', crlf)}\r\nprose`,
    )
  })

  it.each([
    ['a line of 15 characters', `\n${'A'.repeat(15)}\nmore`],
    ['a line with prose after the base64', `\n${LINE} and prose`],
    ['a line with three padding characters', `\n${LINE}===`],
    ['a line after a blank line', `\n\n${LINE}`],
    ['a line after a lone carriage return', `\r${LINE}`],
    ['a line after a padded line', `==\n${LINE}`],
  ])('stops before %s', (_name, rest) => {
    const head = `data:image/png;base64,${LINE}`
    const consumed = rest.startsWith('==') ? `${head}==` : head
    expect(replaceMcpBinaryPayloads(`${head}${rest}`)).toBe(
      `${omitted('image/png', consumed)}${rest.slice(consumed.length - head.length)}`,
    )
  })

  it('takes a wrapped line that ends the text or ends with padding before a line break', () => {
    const atEnd = `data:image/png;base64,${LINE}\n${LINE}`
    const padded = `data:image/png;base64,${LINE}\n${LINE}==`
    expect(replaceMcpBinaryPayloads(atEnd)).toBe(omitted('image/png', atEnd))
    expect(replaceMcpBinaryPayloads(`${padded}\r\nx`)).toBe(`${omitted('image/png', padded)}\r\nx`)
  })

  it('removes exactly what the former pattern removed, over 5,000 generated texts', () => {
    const random = seededRandom(604)
    let removed = 0
    for (let index = 0; index < 5_000; index += 1) {
      // Too short to be taken for bare base64, so only data URIs change.
      const text = generatedText(random)
      const expected = formerReplacement(text)
      if (expected !== text) removed += 1
      expect([text, replaceMcpBinaryPayloads(text)]).toEqual([text, expected])
    }
    expect(removed).toBeGreaterThan(1_000)
  })

  // The former pattern overflowed V8's regular expression stack past about 5.25 MiB of wrapped
  // base64 on Electron's Node (RangeError: Maximum call stack size exceeded); Bun accepted it.
  it('removes a 6 MiB wrapped data URI', () => {
    const lines = Array.from({ length: Math.ceil((6 * 1024 * 1024) / 77) }, () => 'aB3+'.repeat(19))
    const dataUri = `data:image/png;base64,${lines.join('\n')}==`

    expect(replaceMcpBinaryPayloads(`Shot: ${dataUri}\nDone`)).toBe(
      `Shot: ${omitted('image/png', dataUri)}\nDone`,
    )
  })
})
