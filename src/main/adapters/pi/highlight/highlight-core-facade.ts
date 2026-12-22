/**
 * `highlight.js/lib/core.js` in the main bundle: the main build resolves Pi's import of it here
 * (scripts/vite/highlight-languages-lazy-module.ts), keeping highlight.js's core and eager grammars
 * out of startup chunks until highlighting or `loadAllHighlightLanguages()` is actually used.
 */
import { highlightCoreFacade } from './highlight-languages-module'

export default highlightCoreFacade
