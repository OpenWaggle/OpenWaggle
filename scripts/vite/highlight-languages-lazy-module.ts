import { readFileSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import type { Plugin } from 'vite'
import { HIGHLIGHT_LANGUAGES_MODULE_FILE_NAME } from '../../src/main/utils/main-lazy-module-file-names'
import {
  HIGHLIGHT_JS_CORE_SPECIFIER,
  HIGHLIGHT_JS_LANGUAGES_SPECIFIER,
} from '../../src/main/adapters/pi/highlight/highlight-languages-module-file'
import type { MainLazyModule } from './main-lazy-modules'

/** Pi's syntax highlighting module, which imports highlight.js's core and its eager languages. */
export function piSyntaxHighlightFile() {
  const piManifest = realpathSync(
    path.resolve('node_modules/@earendil-works/pi-coding-agent/package.json'),
  )
  return path.join(path.dirname(piManifest), 'dist', 'utils', 'syntax-highlight.js')
}

/** A file of the highlight.js Pi imports: it comes with Pi rather than as the app's dependency. */
export function highlightJsFile(file: string) {
  const manifest = createRequire(piSyntaxHighlightFile()).resolve('highlight.js/package.json')
  return path.join(path.dirname(manifest), file)
}

const PI_HIGHLIGHT_IMPORT = /^import (?<name>\w+) from "highlight\.js\/(?<file>lib\/[^"]+)";$/gmu
/** Any import statement of highlight.js, however it is written. */
const ANY_HIGHLIGHT_IMPORT = /^import\b[^\n]*["']highlight\.js(?:\/[^"']*)?["']/gmu
const HIGHLIGHT_CORE = 'lib/core.js'
const LANGUAGE_FILE = /^lib\/languages\/(?<language>[\w-]+)\.js$/u

function unreadablePiImports(reason: string) {
  return new Error(
    'scripts/vite/highlight-languages-lazy-module.ts cannot read every highlight.js import of ' +
      `Pi's dist/utils/syntax-highlight.js: ${reason}. It reads ` +
      '`import <language> from "highlight.js/lib/languages/<language>.js";` and the core\'s ' +
      'import: teach it how Pi imports highlight.js now.',
  )
}

/**
 * The highlight.js files a built module imports when it loads, as paths inside the package. It
 * reads imports written as Pi's build writes them, and fails on one written another way or on a
 * module with no import of the core: a short list would leave an unreplaced import that puts
 * highlight.js back into the main bundle, failing `check:main-bundle`. Each language must be
 * imported under its file's name: Pi registers it under that name, and the lazy core facade finds
 * its grammar by it (highlight-languages-module.ts).
 */
export function highlightFilesImportedBy(source: string) {
  const imports = [...source.matchAll(PI_HIGHLIGHT_IMPORT)].flatMap((match) =>
    match.groups?.file === undefined || match.groups.name === undefined
      ? []
      : [{ name: match.groups.name, file: match.groups.file }],
  )
  const statements = source.match(ANY_HIGHLIGHT_IMPORT) ?? []
  if (imports.length !== statements.length) throw unreadablePiImports('an import written otherwise')
  if (!imports.some(({ file }) => file === HIGHLIGHT_CORE)) {
    throw unreadablePiImports('no import of its core')
  }
  for (const { name, file } of imports) {
    if (file === HIGHLIGHT_CORE) continue
    if (LANGUAGE_FILE.exec(file)?.groups?.language !== name) {
      throw unreadablePiImports(`${file} is imported as ${name}`)
    }
  }
  return imports.map(({ file }) => file)
}

const PI_EAGER_LANGUAGES_OBJECT = /^const eagerLanguages = \{(?<entries>[^}]*)\};$/mu

function unreadablePiRegistrations(reason: string) {
  return new Error(
    'scripts/vite/highlight-languages-lazy-module.ts cannot match the eager languages Pi registers ' +
      `in its dist/utils/syntax-highlight.js to the ones it imports: ${reason}. It reads ` +
      '`const eagerLanguages = { <language>, … };` with one shorthand key per imported language: ' +
      'teach it how Pi registers its eager languages now.',
  )
}

/**
 * Checks that Pi registers each eager language under the name it imports it as: the lazy core
 * facade finds a language's grammar by the name Pi registers it under
 * (highlight-languages-module.ts), and highlight.js would quietly install plain text for one it
 * cannot find. Reads Pi's `const eagerLanguages = { python, java, … }`, whose entries must be
 * shorthand properties naming the imported languages, every one of them.
 */
export function checkPiEagerRegistrations(source: string, languages: readonly string[]) {
  const entries = PI_EAGER_LANGUAGES_OBJECT.exec(source)?.groups?.entries
  if (entries === undefined) {
    throw unreadablePiRegistrations('no `const eagerLanguages = { … };` object')
  }
  const registered = entries
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '')
  const unread = registered.filter((entry) => !/^\w+$/u.test(entry))
  if (unread.length > 0) throw unreadablePiRegistrations(`eagerLanguages has ${unread.join(', ')}`)
  const sorted = (names: readonly string[]) => [...names].sort().join(', ')
  if (sorted(registered) !== sorted(languages)) {
    throw unreadablePiRegistrations(
      `eagerLanguages registers ${sorted(registered)}, not the imported ${sorted(languages)}`,
    )
  }
}

/**
 * The highlight.js files Pi's syntax highlighting imports when it loads: the core and the eager
 * languages it registers on it. Read from its static imports, so a Pi release that registers other
 * languages at startup keeps them replaced with the lazy facade and no-op placeholder.
 */
function piStartupHighlightFiles() {
  const source = readFileSync(piSyntaxHighlightFile(), 'utf8')
  const files = highlightFilesImportedBy(source)
  checkPiEagerRegistrations(
    source,
    files.flatMap((file) => LANGUAGE_FILE.exec(file)?.groups?.language ?? []),
  )
  return files
}

/** The names of the languages Pi registers when its syntax highlighting module loads, in order. */
export function piEagerHighlightLanguages() {
  return piStartupHighlightFiles().flatMap((file) => {
    const language = LANGUAGE_FILE.exec(file)?.groups?.language
    return language === undefined ? [] : [language]
  })
}

const INDEX_REGISTRATION =
  /^hljs\.registerLanguage\('(?<name>[\w-]+)', require\('\.\/languages\/(?<file>[\w-]+)'\)\);$/gmu

/**
 * Every language highlight.js's `lib/index.js` registers, in its order, each with its grammar's
 * file. Fails when a registration is written another way, which would leave a language out.
 */
export function highlightIndexLanguages(source: string) {
  const languages = [...source.matchAll(INDEX_REGISTRATION)].flatMap((match) =>
    match.groups?.name === undefined || match.groups.file === undefined
      ? []
      : [{ name: match.groups.name, file: `lib/languages/${match.groups.file}.js` }],
  )
  const registrations = source.match(/registerLanguage\(/gu)?.length ?? 0
  if (languages.length === 0 || languages.length !== registrations) {
    throw new Error(
      'scripts/vite/highlight-languages-lazy-module.ts cannot read every language highlight.js ' +
        "registers in lib/index.js. It reads `hljs.registerLanguage('<name>', " +
        "require('./languages/<file>'));`: teach it how highlight.js lists its languages now.",
    )
  }
  return languages
}

/**
 * The CommonJS source of `HIGHLIGHT_JS_LANGUAGES_SPECIFIER` in the lazy module's build: each
 * language of `lib/index.js` by its name, in its order, as its grammar definition. Nothing is
 * registered when the file loads: the facade registers what Pi registered, and the rest when Pi
 * asks for every language.
 */
export function highlightLanguageDefinitionsSource(
  languages: readonly { readonly name: string; readonly file: string }[],
  fileOf: (file: string) => string,
) {
  const entries = languages.map(
    ({ name, file }) => `  ${JSON.stringify(name)}: require(${JSON.stringify(fileOf(file))}),`,
  )
  return `module.exports = {\n${entries.join('\n')}\n};\n`
}

const LANGUAGES_ID = '\0openwaggle-highlight-js-languages'

/** Resolves the lazy module entry's two highlight.js specifiers to the package Pi's import finds. */
export function highlightJsEntryPlugin() {
  return {
    name: 'openwaggle:highlight-js-entry',
    enforce: 'pre',
    resolveId: {
      order: 'pre',
      handler(source) {
        if (source === HIGHLIGHT_JS_CORE_SPECIFIER) return highlightJsFile(HIGHLIGHT_CORE)
        return source === HIGHLIGHT_JS_LANGUAGES_SPECIFIER ? LANGUAGES_ID : null
      },
    },
    load(id) {
      if (id !== LANGUAGES_ID) return null
      const index = readFileSync(highlightJsFile(path.join('lib', 'index.js')), 'utf8')
      return {
        code: highlightLanguageDefinitionsSource(highlightIndexLanguages(index), highlightJsFile),
        moduleType: 'js',
      }
    },
  } satisfies Plugin
}

const PI_EAGER_LANGUAGE_SPECIFIERS = piStartupHighlightFiles()
  .filter((file) => file !== HIGHLIGHT_CORE)
  .map((file) => `highlight.js/${file}`)

/**
 * highlight.js's core and every language definition, unregistered
 * (src/main/adapters/pi/highlight/highlight-languages-module-file.ts). No highlight.js file stays
 * in the main bundle: Pi's imports of `lib/core.js` and its eager languages resolve to a lazy
 * facade and a placeholder, and its `lib/index.js` import asks the facade for every language. The
 * facade loads this file on the first highlight, registers the languages Pi registered, and the
 * rest when Pi asks for them all, so highlighting behaves as it does with the package itself.
 */
export const HIGHLIGHT_LANGUAGES_LAZY_MODULE: MainLazyModule = {
  entry: path.resolve('src/main/adapters/pi/highlight/highlight-languages-module-entry.ts'),
  fileName: HIGHLIGHT_LANGUAGES_MODULE_FILE_NAME,
  external: [],
  owns: ['highlight.js'],
  replaces: [
    {
      specifiers: ['highlight.js/lib/index.js'],
      loader: path.resolve('src/main/adapters/pi/highlight/highlight-all-languages.ts'),
    },
    {
      specifiers: [`highlight.js/${HIGHLIGHT_CORE}`],
      loader: path.resolve('src/main/adapters/pi/highlight/highlight-core-facade.ts'),
    },
    {
      specifiers: PI_EAGER_LANGUAGE_SPECIFIERS,
      loader: path.resolve('src/main/adapters/pi/highlight/highlight-eager-language.ts'),
    },
  ],
  plugins: [highlightJsEntryPlugin()],
}
