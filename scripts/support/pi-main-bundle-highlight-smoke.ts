/**
 * Pi's syntax highlighting inside a bundle built with OpenWaggle's main configuration. Pi registers
 * 21 languages on highlight.js's core when its syntax highlighting module loads, and every other
 * one when `loadAllHighlightLanguages()` imports `highlight.js/lib/index.js`. The main build keeps
 * those languages in a file of its own beside the main bundle (scripts/vite/main-lazy-modules.ts):
 * Pi's import resolves to a loader that requires the file and registers its languages on the core
 * the bundle holds. Only a bundle shows whether they land on the core Pi highlights with, so this
 * asks Pi about a language outside the 21 before and after the load, and highlights it through
 * Pi's own `highlight`. It also shows that nothing earlier in the smoke loaded the file.
 */
import { createRequire } from 'node:module'
import path from 'node:path'
import { HIGHLIGHT_LANGUAGES_MODULE_FILE_NAME } from '../../src/main/adapters/pi/highlight/highlight-languages-module-file'

/** A language highlight.js lists in `lib/index.js` that Pi does not register at startup. */
const LATE_LANGUAGE = 'haskell'
const LATE_LANGUAGE_CODE = 'main :: IO ()\nmain = putStrLn "bundle"'
/** What Pi's `highlight` makes of it with a theme that marks types and strings. */
const EXPECTED_HIGHLIGHT = 'main :: [type:IO] ()\nmain = putStrLn [string:"bundle"]'

/**
 * Pi's own syntax highlighting module, the one the bundle's Pi imports: the build resolves this
 * path to the module's real file, as it resolves Pi's import of it. Pi exports none of it by name.
 */
const loadPiSyntaxHighlight = () =>
  import('../../node_modules/@earendil-works/pi-coding-agent/dist/utils/syntax-highlight.js')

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

export async function checkBundledHighlightLanguages(bundleDirectory: string) {
  const piSyntaxHighlight = await loadPiSyntaxHighlight()
  if (piSyntaxHighlight.supportsLanguage(LATE_LANGUAGE)) {
    throw smokeFailure(`Pi knew ${LATE_LANGUAGE} before loadAllHighlightLanguages()`)
  }
  if (languagesModuleLoaded(bundleDirectory)) {
    throw smokeFailure(
      `${HIGHLIGHT_LANGUAGES_MODULE_FILE_NAME} loaded before loadAllHighlightLanguages() did`,
    )
  }
  const eagerLanguages = piSyntaxHighlight.getHighlightLanguageCount()
  await piSyntaxHighlight.loadAllHighlightLanguages()
  if (!languagesModuleLoaded(bundleDirectory)) {
    throw smokeFailure(
      `loadAllHighlightLanguages() did not load ${HIGHLIGHT_LANGUAGES_MODULE_FILE_NAME}`,
    )
  }
  // Pi resolves the load even when its import failed, so a failure shows only here.
  if (!piSyntaxHighlight.supportsLanguage(LATE_LANGUAGE)) {
    throw smokeFailure(
      `Pi does not know ${LATE_LANGUAGE} after loadAllHighlightLanguages(): its import of ` +
        `highlight.js/lib/index.js failed, or registered the languages on another core`,
    )
  }
  const highlighted = piSyntaxHighlight.highlight(LATE_LANGUAGE_CODE, {
    language: LATE_LANGUAGE,
    theme: {
      type: (text) => `[type:${text}]`,
      string: (text) => `[string:${text}]`,
    },
  })
  if (highlighted !== EXPECTED_HIGHLIGHT) {
    throw smokeFailure(`Pi highlighted ${LATE_LANGUAGE} as ${JSON.stringify(highlighted)}`)
  }
  return `${LATE_LANGUAGE} highlighted through ${HIGHLIGHT_LANGUAGES_MODULE_FILE_NAME}, ${String(eagerLanguages)} -> ${String(piSyntaxHighlight.getHighlightLanguageCount())} languages`
}
