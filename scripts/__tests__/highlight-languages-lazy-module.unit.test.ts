import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  HIGHLIGHT_LANGUAGES_LAZY_MODULE,
  highlightFilesImportedBy,
} from '../vite/highlight-languages-lazy-module'

describe('the highlight.js languages lazy module', () => {
  // The file must register on the main bundle's core, so the core lib/index.js requires is the one
  // file it carries a stand-in for. A highlight.js upgrade that moves either would otherwise
  // bundle a second core the languages land on, unseen by Pi.
  it('builds highlight-languages-module.js from the lib/index.js of the highlight.js Pi imports, with a stand-in for its core', () => {
    const { entry, standIns } = HIGHLIGHT_LANGUAGES_LAZY_MODULE
    const highlightRoot = path.dirname(path.dirname(entry))
    const manifest: unknown = JSON.parse(
      readFileSync(path.join(highlightRoot, 'package.json'), 'utf8'),
    )

    expect(manifest).toMatchObject({ name: 'highlight.js', main: './lib/index.js' })
    expect(path.relative(highlightRoot, entry)).toBe(path.join('lib', 'index.js'))
    expect(readFileSync(entry, 'utf8')).toMatch(/^var hljs = require\('\.\/core'\);$/mu)
    expect(standIns).toEqual([
      {
        specifier: 'highlight.js/lib/core.js',
        file: path.join(highlightRoot, 'lib', 'core.js'),
        module: path.resolve('src/main/adapters/pi/highlight/highlight-language-list.ts'),
      },
    ])
  })

  // How many languages is Pi's choice, read from its imports: a Pi release may change it.
  it('leaves in the main bundle only the highlight.js core and the languages Pi registers at startup', () => {
    const shares = HIGHLIGHT_LANGUAGES_LAZY_MODULE.shares ?? []

    expect(shares.filter((file) => !/^lib\/languages\/[a-z0-9-]+\.js$/u.test(file))).toEqual([
      'lib/core.js',
    ])
    expect(shares).toEqual(
      expect.arrayContaining(['lib/languages/bash.js', 'lib/languages/typescript.js']),
    )
  })

  it('reads the highlight.js files a module imports when it loads', () => {
    const source = [
      'import hljs from "highlight.js/lib/core.js";',
      'import bash from "highlight.js/lib/languages/bash.js";',
      'import { decode } from "./html.js";',
      '    void import("highlight.js/lib/index.js").then(() => resolve());',
    ].join('\n')

    expect(highlightFilesImportedBy(source)).toEqual(['lib/core.js', 'lib/languages/bash.js'])
  })

  // A file it could not read would leave the list short, and check:main-bundle would then blame the
  // main bundle for holding a file Pi imports at startup.
  it.each([
    ['in single quotes', "import hljs from 'highlight.js/lib/core.js';"],
    ['with named imports', 'import hljs, { HLJSApi } from "highlight.js/lib/core.js";'],
    ['for its side effects', 'import "highlight.js/lib/languages/bash.js";'],
    ['of the package itself', 'import hljs from "highlight.js";'],
  ])('refuses an import of highlight.js written %s, which it cannot read', (_form, statement) => {
    const source = `import hljs from "highlight.js/lib/core.js";\n${statement}`

    expect(() => highlightFilesImportedBy(source)).toThrow(
      'cannot read every highlight.js import of Pi',
    )
  })

  it('refuses a module that no longer imports the highlight.js core', () => {
    expect(() =>
      highlightFilesImportedBy('import bash from "highlight.js/lib/languages/bash.js";'),
    ).toThrow('cannot read every highlight.js import of Pi')
  })
})
