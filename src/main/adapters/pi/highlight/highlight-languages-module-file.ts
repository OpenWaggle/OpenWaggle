/**
 * highlight.js's full language set in a built app. Pi registers 21 languages on highlight.js's
 * core when its syntax highlighting module loads, and the rest only when
 * `loadAllHighlightLanguages()` imports `highlight.js/lib/index.js` (874 KiB), which only Pi's
 * interactive terminal mode calls. The main build keeps those languages out of the main bundle,
 * which the desktop app, the Session Host and every CLI command read and compile at startup, and
 * emits them to this file beside it (scripts/vite/main-lazy-modules.ts). Pi's import of
 * `highlight.js/lib/index.js` resolves to highlight-all-languages.ts, which requires it.
 *
 * The build scripts import this module, so it imports nothing.
 */
export const HIGHLIGHT_LANGUAGES_MODULE_FILE_NAME = 'highlight-languages-module.js'
