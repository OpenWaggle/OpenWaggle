import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it } from 'vitest'
import { EAGER_LANGUAGE_ALIASES } from '../../src/main/adapters/pi/highlight/highlight-languages-module'
import {
  HIGHLIGHT_JS_CORE_SPECIFIER,
  HIGHLIGHT_JS_LANGUAGES_SPECIFIER,
} from '../../src/main/adapters/pi/highlight/highlight-languages-module-file'
import {
  checkPiEagerRegistrations,
  HIGHLIGHT_LANGUAGES_LAZY_MODULE,
  highlightFilesImportedBy,
  highlightIndexLanguages,
  highlightJsEntryPlugin,
  highlightJsFile,
  highlightLanguageDefinitionsSource,
  piEagerHighlightLanguages,
} from '../vite/highlight-languages-lazy-module'
import { mainBundleLoaderOf } from '../vite/main-lazy-modules'

const requireHighlightJs = createRequire(highlightJsFile('package.json'))

/** The aliases a grammar of Pi's highlight.js declares, as `registerLanguage` reads them. */
function grammarAliases(language: string) {
  const core: unknown = requireHighlightJs('./lib/core.js')
  const definition: unknown = requireHighlightJs(`./lib/languages/${language}.js`)
  if (typeof definition !== 'function') throw new Error(`${language} is not a grammar`)
  const grammar: unknown = definition(core)
  const aliases: unknown =
    typeof grammar === 'object' && grammar !== null ? Reflect.get(grammar, 'aliases') : undefined
  return Array.isArray(aliases) ? aliases.map(String) : []
}

describe('the highlight.js languages lazy module', () => {
  it('builds highlight-languages-module.js from its entry, with no highlight.js file shared', () => {
    const { entry, shares, standIns } = HIGHLIGHT_LANGUAGES_LAZY_MODULE

    expect(entry).toBe(
      path.resolve('src/main/adapters/pi/highlight/highlight-languages-module-entry.ts'),
    )
    expect(shares).toBeUndefined()
    expect(standIns).toBeUndefined()
  })

  it("resolves the entry's core to Pi's highlight.js and its languages to their definitions", () => {
    const plugin = highlightJsEntryPlugin()
    const resolve = (source: string) => plugin.resolveId.handler.call(fromPartial({}), source)

    expect(resolve(HIGHLIGHT_JS_CORE_SPECIFIER)).toBe(highlightJsFile(path.join('lib', 'core.js')))
    expect(resolve('highlight.js/lib/core.js')).toBeNull()
    const languages = plugin.load.call(
      fromPartial({}),
      String(resolve(HIGHLIGHT_JS_LANGUAGES_SPECIFIER)),
    )

    expect(languages?.code).toContain(
      `"haskell": require(${JSON.stringify(highlightJsFile('lib/languages/haskell.js'))}),`,
    )
    expect(languages?.code).not.toContain('registerLanguage')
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
  // main bundle, failing check:main-bundle; a language under another name would find no grammar.
  it.each([
    ['in single quotes', "import hljs from 'highlight.js/lib/core.js';"],
    ['with named imports', 'import hljs, { HLJSApi } from "highlight.js/lib/core.js";'],
    ['for its side effects', 'import "highlight.js/lib/languages/bash.js";'],
    ['of the package itself', 'import hljs from "highlight.js";'],
    ['under another name', 'import shell from "highlight.js/lib/languages/bash.js";'],
  ])('refuses an import of highlight.js written %s', (_form, statement) => {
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

  it('accepts eager registrations that name every imported language as shorthand', () => {
    const source = 'const eagerLanguages = {\n    bash,\n    c,\n};'

    expect(() => checkPiEagerRegistrations(source, ['c', 'bash'])).not.toThrow()
  })

  // The facade finds a grammar by the name Pi registers it under; highlight.js would install plain
  // text for a name it cannot find, and the language count would not show it.
  it.each([
    ['under another key', 'const eagerLanguages = {\n    js: javascript,\n};', ['javascript']],
    ['missing a language', 'const eagerLanguages = {\n    bash,\n};', ['bash', 'c']],
    ['with no such object', 'for (const language of languages) {}', ['bash']],
  ] as const)('refuses Pi registering its eager languages %s', (_form, source, languages) => {
    expect(() => checkPiEagerRegistrations(source, languages)).toThrow(
      'cannot match the eager languages Pi registers',
    )
  })

  it("reads every language of highlight.js's lib/index.js, in its order", () => {
    const languages = highlightIndexLanguages(
      readFileSync(highlightJsFile(path.join('lib', 'index.js')), 'utf8'),
    )

    expect(languages).toHaveLength(191)
    expect(languages.slice(0, 2)).toEqual([
      { name: '1c', file: 'lib/languages/1c.js' },
      { name: 'abnf', file: 'lib/languages/abnf.js' },
    ])
    expect(languages.map(({ name }) => name)).toEqual(
      expect.arrayContaining([...piEagerHighlightLanguages(), 'haskell', 'ini']),
    )
  })

  it('refuses a lib/index.js registration written another way, which would drop a language', () => {
    const source = [
      "hljs.registerLanguage('bash', require('./languages/bash'));",
      'hljs.registerLanguage("c", require("./languages/c"));',
    ].join('\n')

    expect(() => highlightIndexLanguages(source)).toThrow('cannot read every language')
  })

  it('writes each definition under its name and registers none', () => {
    expect(
      highlightLanguageDefinitionsSource(
        [{ name: 'c-like', file: 'lib/languages/c-like.js' }],
        (file) => `/hl/${file}`,
      ),
    ).toBe('module.exports = {\n  "c-like": require("/hl/lib/languages/c-like.js"),\n};\n')
  })

  // The facade answers `supportsLanguage("ts")` from this table before the grammars load.
  it('lists the aliases of each language Pi registers at startup as its grammar declares them', () => {
    const eager = piEagerHighlightLanguages()

    expect(eager).toHaveLength(21)
    expect(
      Object.fromEntries(eager.map((language) => [language, grammarAliases(language)])),
    ).toEqual(
      Object.fromEntries(
        eager.map((language) => [language, [...(EAGER_LANGUAGE_ALIASES.get(language) ?? [])]]),
      ),
    )
    expect([...EAGER_LANGUAGE_ALIASES.keys()].filter((name) => !eager.includes(name))).toEqual([])
  })
})
