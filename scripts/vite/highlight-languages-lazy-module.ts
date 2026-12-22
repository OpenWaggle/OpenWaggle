import { readFileSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { HIGHLIGHT_LANGUAGES_MODULE_FILE_NAME } from '../../src/main/adapters/pi/highlight/highlight-languages-module-file'
import type { MainLazyModule } from './main-lazy-modules'

/** Pi's syntax highlighting module, which imports highlight.js's core and its eager languages. */
function piSyntaxHighlightFile() {
  const piManifest = realpathSync(
    path.resolve('node_modules/@earendil-works/pi-coding-agent/package.json'),
  )
  return path.join(path.dirname(piManifest), 'dist', 'utils', 'syntax-highlight.js')
}

/** A file of the highlight.js Pi imports: it comes with Pi rather than as the app's dependency. */
function highlightJsFile(file: string) {
  const manifest = createRequire(piSyntaxHighlightFile()).resolve('highlight.js/package.json')
  return path.join(path.dirname(manifest), file)
}

const PI_HIGHLIGHT_IMPORT = /^import \w+ from "highlight\.js\/(?<file>lib\/[^"]+)";$/gmu
/** Any import statement of highlight.js, however it is written. */
const ANY_HIGHLIGHT_IMPORT = /^import\b[^\n]*["']highlight\.js(?:\/[^"']*)?["']/gmu
const HIGHLIGHT_CORE = 'lib/core.js'

/**
 * The highlight.js files a built module imports when it loads, as paths inside the package. It
 * reads imports written as Pi's build writes them, and fails on one written another way or on a
 * module with no import of the core: a short list would leave an unreplaced import that puts
 * highlight.js back into the main bundle, failing `check:main-bundle`.
 */
export function highlightFilesImportedBy(source: string) {
  const files = [...source.matchAll(PI_HIGHLIGHT_IMPORT)].flatMap((match) =>
    match.groups?.file === undefined ? [] : [match.groups.file],
  )
  const statements = source.match(ANY_HIGHLIGHT_IMPORT) ?? []
  if (files.length !== statements.length || !files.includes(HIGHLIGHT_CORE)) {
    throw new Error(
      'scripts/vite/highlight-languages-lazy-module.ts cannot read every highlight.js import of ' +
        "Pi's dist/utils/syntax-highlight.js, or finds no import of its core. It reads " +
        '`import name from "highlight.js/lib/<file>";`: teach it how Pi imports highlight.js now.',
    )
  }
  return files
}

/**
 * The highlight.js files Pi's syntax highlighting imports when it loads: the core and the eager
 * languages it registers on it. Read from its static imports, so a Pi release that registers other
 * languages at startup keeps them replaced with the lazy facade and no-op placeholder.
 */
function piStartupHighlightFiles() {
  return highlightFilesImportedBy(readFileSync(piSyntaxHighlightFile(), 'utf8'))
}

const PI_EAGER_LANGUAGE_SPECIFIERS = piStartupHighlightFiles()
  .filter((file) => file !== HIGHLIGHT_CORE)
  .map((file) => `highlight.js/${file}`)

/**
 * highlight.js's core and full language set
 * (src/main/adapters/pi/highlight/highlight-languages-module-file.ts), built directly from the
 * package's own `lib/index.js`. Neither the core nor Pi's 21 eager languages stay in the main
 * bundle: Pi's imports of `lib/core.js` and its eager languages resolve to a small lazy facade and
 * placeholder, and its `lib/index.js` import loads this file on demand.
 */
export const HIGHLIGHT_LANGUAGES_LAZY_MODULE: MainLazyModule = {
  entry: highlightJsFile(path.join('lib', 'index.js')),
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
}
