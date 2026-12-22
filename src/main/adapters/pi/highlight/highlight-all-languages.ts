/**
 * `highlight.js/lib/index.js` in the main bundle: the main build resolves Pi's dynamic import of it
 * here (scripts/vite/highlight-languages-lazy-module.ts). Pi imports it in
 * `loadAllHighlightLanguages()`, which has `highlightCoreFacade` load
 * `highlight-languages-module.js` and register its 191 languages, as `lib/index.js` does.
 */
import { loadAllHighlightLanguagesCore } from './highlight-languages-module'

export default loadAllHighlightLanguagesCore()
