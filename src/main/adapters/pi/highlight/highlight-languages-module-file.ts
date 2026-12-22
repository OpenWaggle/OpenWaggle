/**
 * highlight.js's core and full language set in a built app. Pi imports highlight.js's core and 21
 * eager languages when its syntax highlighting module loads, and the full 191-language set when
 * `loadAllHighlightLanguages()` imports `highlight.js/lib/index.js`. The main build keeps all of
 * highlight.js out of the main startup bundles and emits `lib/index.js` into this file beside them
 * (scripts/vite/highlight-languages-lazy-module.ts), loaded on demand through
 * `highlight-core-facade.ts` and `highlight-all-languages.ts`.
 *
 * The build scripts import this module, so it imports nothing.
 */
export const HIGHLIGHT_LANGUAGES_MODULE_FILE_NAME = 'highlight-languages-module.js'
