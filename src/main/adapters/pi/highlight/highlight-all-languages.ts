/**
 * `highlight.js/lib/index.js` in the main bundle: the main build resolves Pi's dynamic import of it
 * here (scripts/vite/highlight-languages-lazy-module.ts). Pi imports it in
 * `loadAllHighlightLanguages()`, which loads `highlight-languages-module.js` and activates the full
 * highlight.js core and 191 languages behind `highlightCoreFacade`.
 */
import { loadAllHighlightLanguagesCore } from './highlight-languages-module'

export default loadAllHighlightLanguagesCore()
