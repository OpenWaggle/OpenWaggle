import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  HIGHLIGHT_LANGUAGES_LAZY_MODULE,
  highlightFilesImportedBy,
} from '../vite/highlight-languages-lazy-module'
import { mainBundleLoaderOf } from '../vite/main-lazy-modules'

describe('the highlight.js languages lazy module', () => {
  // The emitted file bundles highlight.js's own core and full language list directly so nothing
  // from highlight.js stays in the main startup bundles.
  it('builds highlight-languages-module.js directly from highlight.js lib/index.js with no shared files', () => {
    const { entry, shares, standIns } = HIGHLIGHT_LANGUAGES_LAZY_MODULE
    const highlightRoot = path.dirname(path.dirname(entry))
    const manifest: unknown = JSON.parse(
      readFileSync(path.join(highlightRoot, 'package.json'), 'utf8'),
    )

    expect(manifest).toMatchObject({ name: 'highlight.js', main: './lib/index.js' })
    expect(path.relative(highlightRoot, entry)).toBe(path.join('lib', 'index.js'))
    expect(shares).toBeUndefined()
    expect(standIns).toBeUndefined()
  })

  it('replaces highlight.js core, eager languages, and full index in the main build', () => {
    expect(mainBundleLoaderOf('highlight.js/lib/index.js')).toBe(
      path.resolve('src/main/adapters/pi/highlight/highlight-all-languages.ts'),
    )
    expect(mainBundleLoaderOf('highlight.js/lib/core.js')).toBe(
      path.resolve('src/main/adapters/pi/highlight/highlight-core-facade.ts'),
    )
    expect(mainBundleLoaderOf('highlight.js/lib/languages/bash.js')).toBe(
      path.resolve('src/main/adapters/pi/highlight/highlight-eager-language.ts'),
    )
    expect(mainBundleLoaderOf('highlight.js/lib/languages/typescript.js')).toBe(
      path.resolve('src/main/adapters/pi/highlight/highlight-eager-language.ts'),
    )
    expect(mainBundleLoaderOf('highlight.js/lib/languages/haskell.js')).toBeNull()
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

  // A file it could not read would leave an unreplaced import that puts highlight.js back into the
  // main bundle, failing check:main-bundle.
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
