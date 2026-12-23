/**
 * highlight.js's core and every language definition in a built app, none registered. Pi imports
 * highlight.js's core and 21 eager languages when its syntax highlighting module loads, and the
 * full 191-language set when `loadAllHighlightLanguages()` imports `highlight.js/lib/index.js`. The
 * main build keeps all of highlight.js out of the main startup bundles and emits the core and the
 * definitions into this file beside them (scripts/vite/highlight-languages-lazy-module.ts), loaded
 * on demand through `highlight-core-facade.ts` and `highlight-all-languages.ts`.
 *
 * The build scripts import this module, so it imports nothing.
 */
export const HIGHLIGHT_LANGUAGES_MODULE_FILE_NAME = 'highlight-languages-module.js'

/**
 * How the file's entry (highlight-languages-module-entry.ts) names highlight.js's core and the
 * language definitions. highlight.js comes with Pi, so the app cannot name it; the lazy module's
 * build resolves the first to Pi's copy of `lib/core.js` and the second to a module it writes from
 * `lib/index.js` (highlight-js-modules.d.ts declares both).
 */
export const HIGHLIGHT_JS_CORE_SPECIFIER = 'pi-highlight-js:core'
export const HIGHLIGHT_JS_LANGUAGES_SPECIFIER = 'pi-highlight-js:languages'
