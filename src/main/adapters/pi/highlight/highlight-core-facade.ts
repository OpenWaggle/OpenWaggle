/**
 * `highlight.js/lib/core.js` in the main bundle: the main build resolves Pi's import of it here
 * (scripts/vite/highlight-languages-lazy-module.ts). The facade records the languages Pi registers
 * at startup without loading highlight.js, and on the first highlight loads
 * `highlight-languages-module.js` and registers exactly those on the real core
 * (`createLazyHighlightCore`, highlight-languages-module.ts).
 */
import { highlightCoreFacade } from './highlight-languages-module'

export default highlightCoreFacade
