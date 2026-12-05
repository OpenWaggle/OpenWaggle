/**
 * highlight.js's core, as highlight-all-languages.ts imports it. highlight.js comes with Pi rather
 * than as the app's dependency, so TypeScript cannot find it from the app's source; the main build
 * resolves the import to the file Pi's own import of the core resolves to (`standIns`,
 * scripts/vite/highlight-languages-lazy-module.ts). Its shape is checked where it is used
 * (highlight-languages-module.ts).
 */
declare module 'highlight.js/lib/core.js' {
  const core: unknown
  export default core
}
