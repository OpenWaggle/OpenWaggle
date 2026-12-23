/**
 * What the main build makes highlight-languages-module.js from
 * (scripts/vite/highlight-languages-lazy-module.ts): highlight.js's core and every language
 * definition of its `lib/index.js` by name, in its order. Loading the file registers nothing; the
 * lazy core facade registers what Pi asked for (highlight-languages-module.ts). The specifiers name
 * Pi's copy of highlight.js, which the app cannot name directly.
 */
export { default as core } from 'pi-highlight-js:core'
export { default as languages } from 'pi-highlight-js:languages'
