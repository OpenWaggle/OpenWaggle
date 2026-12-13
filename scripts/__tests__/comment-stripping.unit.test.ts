import { describe, expect, it } from 'vitest'
import { withoutCommentLines } from '../standards/comment-stripping'

describe('withoutCommentLines', () => {
  it('keeps code after a glob string, which a text pass read as a comment opener', () => {
    const source = ["const GLOB = 'src/**'", 'runTheCheck()', '/** doc */', 'export {}'].join('\n')

    const stripped = withoutCommentLines(source, 'scripts/check.ts')

    expect(stripped).toContain('runTheCheck()')
    expect(stripped).not.toContain('doc')
    expect(stripped.length).toBe(source.length)
  })

  it('blanks a comment to the same length, astral characters and carriage returns included', () => {
    const source = 'const a = 1 /* \u{1F600}\r\n */\nconst b = 2'

    expect(withoutCommentLines(source, 'src/a.ts').length).toBe(source.length)
    expect(withoutCommentLines(source, 'src/a.ts')).toContain('const b = 2')
  })

  it('strips a file that does not parse, or is not code, line by line', () => {
    const broken = ['const a = (', '// a comment', 'call()'].join('\n')
    const json = ['{', '  "note": "// not a comment in JSON",', '  "a": 1', '}'].join('\n')

    expect(withoutCommentLines(broken, 'src/broken.ts')).not.toContain('a comment')
    expect(withoutCommentLines(broken, 'src/broken.ts')).toContain('call()')
    expect(withoutCommentLines(json, 'package.json')).toContain('"a": 1')
  })
})
