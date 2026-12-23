/**
 * Pi's syntax highlighting inside a bundle built with OpenWaggle's main configuration. Pi registers
 * 21 languages on highlight.js's core when its syntax highlighting module loads, and every other
 * one when `loadAllHighlightLanguages()` imports `highlight.js/lib/index.js`. The main build keeps
 * all of highlight.js in a file of its own beside the main bundle (scripts/vite/main-lazy-modules.ts):
 * Pi's import of the core resolves to a facade that records Pi's 21 languages, loads the file on
 * the first highlight and registers those 21 on its core, and Pi's `lib/index.js` import has it
 * register the rest. Only a bundle shows whether Pi highlights with that core, so this highlights
 * one of the 21 through Pi's own `highlight` and checks Pi still knows only those, then asks Pi
 * about a language outside them before and after the full load, and highlights it. It also shows
 * that nothing earlier in the smoke loaded the file.
 */
import { createRequire } from 'node:module'
import path from 'node:path'
import { HIGHLIGHT_LANGUAGES_MODULE_FILE_NAME } from '../../src/main/adapters/pi/highlight/highlight-languages-module-file'

/** How many languages Pi registers when its syntax highlighting module loads. */
const PI_EAGER_LANGUAGE_COUNT = 21
/** One of them, highlighted before the full load. */
const EAGER_LANGUAGE = 'typescript'
const EAGER_LANGUAGE_CODE = 'const answer = "bundle"'
const EXPECTED_EAGER_HIGHLIGHT = '[keyword:const] answer = [string:"bundle"]'
/** Languages highlight.js lists in `lib/index.js` that Pi does not register at startup. */
const LATE_LANGUAGES = ['haskell', 'ini'] as const
const [LATE_LANGUAGE] = LATE_LANGUAGES
const LATE_LANGUAGE_CODE = 'main :: IO ()\nmain = putStrLn "bundle"'
/** What Pi's `highlight` makes of it with a theme that marks types and strings. */
const EXPECTED_HIGHLIGHT = 'main :: [type:IO] ()\nmain = putStrLn [string:"bundle"]'

const MARKING_THEME = {
  keyword: (text: string) => `[keyword:${text}]`,
  type: (text: string) => `[type:${text}]`,
  string: (text: string) => `[string:${text}]`,
}

/**
 * Pi's own syntax highlighting module, the one the bundle's Pi imports: the build resolves this
 * path to the module's real file, as it resolves Pi's import of it. Pi exports none of it by name.
 */
const loadPiSyntaxHighlight = () =>
  import('../../node_modules/@earendil-works/pi-coding-agent/dist/utils/syntax-highlight.js')

type PiSyntaxHighlight = Awaited<ReturnType<typeof loadPiSyntaxHighlight>>

function smokeFailure(message: string) {
  return new Error(`Pi main bundle smoke: ${message}`)
}

/** Whether this process required the highlight.js languages module from beside the bundle. */
function languagesModuleLoaded(bundleDirectory: string) {
  const file = path.join(bundleDirectory, HIGHLIGHT_LANGUAGES_MODULE_FILE_NAME)
  return Object.keys(createRequire(file).cache).some(
    (loaded) => path.basename(loaded) === HIGHLIGHT_LANGUAGES_MODULE_FILE_NAME,
  )
}

function assertOnlyEagerLanguages(piSyntaxHighlight: PiSyntaxHighlight, when: string) {
  const count = piSyntaxHighlight.getHighlightLanguageCount()
  if (count !== PI_EAGER_LANGUAGE_COUNT) {
    throw smokeFailure(
      `Pi knew ${String(count)} languages ${when}, not ${String(PI_EAGER_LANGUAGE_COUNT)}`,
    )
  }
  const known = LATE_LANGUAGES.filter((language) => piSyntaxHighlight.supportsLanguage(language))
  if (known.length > 0) throw smokeFailure(`Pi knew ${known.join(', ')} ${when}`)
}

/**
 * Pi's first highlight of one of its 21 languages loads the file synchronously and registers only
 * those 21: highlighting before `loadAllHighlightLanguages()` must not learn the other languages.
 */
function checkEagerHighlight(piSyntaxHighlight: PiSyntaxHighlight, bundleDirectory: string) {
  assertOnlyEagerLanguages(piSyntaxHighlight, 'at startup')
  if (languagesModuleLoaded(bundleDirectory)) {
    throw smokeFailure(`${HIGHLIGHT_LANGUAGES_MODULE_FILE_NAME} loaded before anything highlighted`)
  }
  const highlighted = piSyntaxHighlight.highlight(EAGER_LANGUAGE_CODE, {
    language: EAGER_LANGUAGE,
    theme: MARKING_THEME,
  })
  if (highlighted !== EXPECTED_EAGER_HIGHLIGHT) {
    throw smokeFailure(`Pi highlighted ${EAGER_LANGUAGE} as ${JSON.stringify(highlighted)}`)
  }
  if (!languagesModuleLoaded(bundleDirectory)) {
    throw smokeFailure(
      `highlighting ${EAGER_LANGUAGE} did not load ${HIGHLIGHT_LANGUAGES_MODULE_FILE_NAME}`,
    )
  }
  assertOnlyEagerLanguages(piSyntaxHighlight, `after highlighting ${EAGER_LANGUAGE}`)
}

export async function checkBundledHighlightLanguages(bundleDirectory: string) {
  const piSyntaxHighlight = await loadPiSyntaxHighlight()
  checkEagerHighlight(piSyntaxHighlight, bundleDirectory)
  await piSyntaxHighlight.loadAllHighlightLanguages()
  // Pi resolves the load even when its import failed, so a failure shows only here.
  if (!piSyntaxHighlight.supportsLanguage(LATE_LANGUAGE)) {
    throw smokeFailure(
      `Pi does not know ${LATE_LANGUAGE} after loadAllHighlightLanguages(): its import of ` +
        `highlight.js/lib/index.js failed, or registered the languages on another core`,
    )
  }
  const highlighted = piSyntaxHighlight.highlight(LATE_LANGUAGE_CODE, {
    language: LATE_LANGUAGE,
    theme: MARKING_THEME,
  })
  if (highlighted !== EXPECTED_HIGHLIGHT) {
    throw smokeFailure(`Pi highlighted ${LATE_LANGUAGE} as ${JSON.stringify(highlighted)}`)
  }
  return `${EAGER_LANGUAGE} then ${LATE_LANGUAGE} highlighted through ${HIGHLIGHT_LANGUAGES_MODULE_FILE_NAME}, ${String(PI_EAGER_LANGUAGE_COUNT)} -> ${String(piSyntaxHighlight.getHighlightLanguageCount())} languages`
}
