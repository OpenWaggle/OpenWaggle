/**
 * Builds `@pierre/diffs` with its Shiki highlighter only. Pierre 1.6 can also highlight with its
 * own `@pierre/highlights` lexers, loaded on demand when a surface passes
 * `preferredHighlighter: 'highlights'`. OpenWaggle never does (Pierre's default is `shiki-js`), yet
 * every build that bundles Pierre (the renderer and Pierre's diff worker) carried that backend and
 * its Zed-format theme catalog: about 1 MB and 16 files. Their dynamic imports load a module that
 * throws instead, so choosing that highlighter fails loudly rather than silently.
 */
import type { Plugin } from 'vite'

const UNAVAILABLE_MODULE = '\0openwaggle:pierre-highlights-unavailable'
const PIERRE_DIST = /[\\/]@pierre[\\/]diffs[\\/]dist[\\/]/u
/** The highlights backend (`./backends/highlights.js`, the worker's `./highlights-<hash>.js`). */
const HIGHLIGHTS_BACKEND = /^\.{1,2}\/(?:.*\/)?highlights(?:-[\w-]+)?\.js$/u
const HIGHLIGHTS_PACKAGE = /^@pierre\/highlights(?:\/|$)/u
const UNAVAILABLE_SOURCE = `throw new Error(${JSON.stringify(
  "Pierre's highlights highlighter is not part of OpenWaggle's build; use its Shiki highlighter (scripts/vite/pierre-shiki-only.ts).",
)})\n`

/** Whether a dynamic import from `importer` loads Pierre's highlights backend or its themes. */
export function isPierreHighlightsImport(source: string, importer: string | undefined) {
  if (importer === undefined || !PIERRE_DIST.test(importer)) return false
  return HIGHLIGHTS_BACKEND.test(source) || HIGHLIGHTS_PACKAGE.test(source)
}

/**
 * Every build that bundles Pierre (the renderer and Pierre's diff worker) must stub the backend:
 * if a Pierre upgrade renames its import, the build fails instead of quietly bringing it back.
 * Builds that never import from Pierre (the syntax worker) need no stub.
 */
export function pierreShikiOnlyPlugin() {
  let bundlesPierre = false
  let stubbed = false
  return {
    name: 'openwaggle:pierre-shiki-only',
    apply: 'build',
    enforce: 'pre',
    resolveId(source, importer, options) {
      if (importer !== undefined && PIERRE_DIST.test(importer)) bundlesPierre = true
      if (options.kind !== 'dynamic-import' || !isPierreHighlightsImport(source, importer)) {
        return null
      }
      stubbed = true
      return UNAVAILABLE_MODULE
    },
    load(id) {
      return id === UNAVAILABLE_MODULE ? UNAVAILABLE_SOURCE : null
    },
    generateBundle() {
      if (bundlesPierre && !stubbed) {
        throw new Error(
          '@pierre/diffs no longer loads its highlights highlighter with import(); update scripts/vite/pierre-shiki-only.ts.',
        )
      }
    },
  } satisfies Plugin
}
