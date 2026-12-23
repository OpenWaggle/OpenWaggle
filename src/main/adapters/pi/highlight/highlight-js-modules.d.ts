/**
 * The modules highlight-languages-module-entry.ts re-exports, as it names them
 * (`HIGHLIGHT_JS_CORE_SPECIFIER`, `HIGHLIGHT_JS_LANGUAGES_SPECIFIER`). highlight.js comes with Pi
 * rather than as the app's dependency, so TypeScript cannot find it from the app's source; the
 * lazy module's build resolves both (scripts/vite/highlight-languages-lazy-module.ts). The shapes
 * are checked where the emitted file is loaded (highlight-languages-module.ts).
 */
declare module 'pi-highlight-js:core' {
  const core: unknown
  export default core
}

declare module 'pi-highlight-js:languages' {
  const languages: unknown
  export default languages
}
