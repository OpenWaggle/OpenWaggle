import { describe, expect, it } from 'vitest'
import { wideCharacterFailures } from '../main-bundle-source-width'

describe('the main bundle source width check', () => {
  it('passes a file whose every character is Latin-1', () => {
    const source = 'const text=`caf\u00e9`,gap=`\\u2026`,quote=/[\\u2018\\u2019]/u;'

    expect(wideCharacterFailures('index.js', source)).toEqual([])
  })

  // One such character makes V8 keep the whole file two bytes a character: 16 MB more a process.
  it('fails a file with one character above U+00FF, and shows where it is', () => {
    const source = `const a=1;run(sql\`snippet(t, 1, '', '', ' \u2026 ', 12)\`);const b=2;`

    expect(wideCharacterFailures('index.js', source)).toEqual([
      expect.stringMatching(
        /^out\/main\/index\.js holds 1 character above U\+00FF, the first U\+2026 at offset 42: .*snippet\(t, 1, '', '', ' \u2026 ', 12\)/u,
      ),
    ])
  })

  it('counts every such character and reports the first', () => {
    const source = 'String.raw`you[\u2019]re`;String.raw`[\u2014\u2013]`'

    expect(wideCharacterFailures('web-access-module.js', source)).toEqual([
      expect.stringContaining(
        'out/main/web-access-module.js holds 3 characters above U+00FF, the first U+2019 at offset 15',
      ),
    ])
  })

  it('says how to write the character so the file stays one byte a character', () => {
    const [failure] = wideCharacterFailures('index.js', 'String.raw`\u2019`')

    expect(failure).toContain('tagged template')
    expect(failure).toContain('String.raw')
  })
})
