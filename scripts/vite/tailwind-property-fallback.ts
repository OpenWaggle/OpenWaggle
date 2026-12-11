import type { Plugin } from 'vite'

/**
 * Tailwind gives every `--tw-*` property it uses a starting value twice: once with `@property`,
 * and again for browsers without `@property`, in an `@layer properties` block behind an
 * `@supports` test that only older Safari and Firefox pass. The renderer only ever runs in the
 * Chromium Electron ships, which supports `@property` and fails that test (Electron 45:
 * `CSS.supports` of the condition is false), so the block never applies and only costs bytes on
 * every page load, a little more with each utility that has such a property.
 */
const FALLBACK_LAYER = '@layer properties{@supports '
const FALLBACK_BROWSER_TESTS = ['(-webkit-hyphens:none)', '(-moz-orient:inline)']

/** Where the block that opens at `start` closes, or -1 when it never does. */
function blockEnd(css: string, start: number) {
  let depth = 0
  for (let index = css.indexOf('{', start); index !== -1 && index < css.length; index += 1) {
    if (css[index] === '{') depth += 1
    if (css[index] === '}') depth -= 1
    if (depth === 0) return index + 1
  }
  return -1
}

/**
 * The stylesheet without Tailwind's `@property` fallback layer. Anything else, or a layer that
 * holds more than that one `@supports` block, stays as it is.
 */
export function withoutPropertyFallback(css: string) {
  const start = css.indexOf(FALLBACK_LAYER)
  if (start === -1) return css
  const end = blockEnd(css, start)
  const supportsStart = start + FALLBACK_LAYER.length - '@supports '.length
  if (end === -1 || blockEnd(css, supportsStart) !== end - 1) return css
  const condition = css.slice(supportsStart, css.indexOf('{', supportsStart))
  if (!FALLBACK_BROWSER_TESTS.every((test) => condition.includes(test))) return css
  return css.slice(0, start) + css.slice(end)
}

/** Drops the fallback layer from the renderer's built stylesheets. */
export function tailwindPropertyFallbackPlugin() {
  const plugin: Plugin = {
    name: 'openwaggle-tailwind-property-fallback',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      for (const output of Object.values(bundle)) {
        if (output.type !== 'asset' || !output.fileName.endsWith('.css')) continue
        if (typeof output.source !== 'string') continue
        output.source = withoutPropertyFallback(output.source)
      }
    },
  }
  return plugin
}
