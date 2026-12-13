/**
 * `highlight.js/lib/index.js` in the main bundle: the main build resolves Pi's import of it here
 * (scripts/vite/main-lazy-modules.ts), so the bundle holds none of the languages Pi does not
 * register at startup. Pi imports it only in `loadAllHighlightLanguages()`, which only its
 * interactive terminal mode calls, so this module, and the file it requires, load then and never
 * at startup. Like the package's own `lib/index.js`, it registers every language on highlight.js's
 * core and exports that core. The build resolves the import below to the file Pi's own import of
 * the core resolves to, so it is the instance Pi registered its 21 languages on and highlights
 * with.
 */
import highlightCore from 'highlight.js/lib/core.js'
import { registerAllHighlightLanguages } from './highlight-languages-module'

registerAllHighlightLanguages(highlightCore)

export default highlightCore
