import { describe, expect, it } from 'vitest'
import { hasPropertiesLayer, withoutPropertyFallback } from '../vite/tailwind-property-fallback'

// Tailwind 4's minified output, shortened to two properties.
const FALLBACK =
  '@layer properties{@supports (((-webkit-hyphens:none)) and (not (margin-trim:block))) or ((-moz-orient:inline) and (not (color:rgb(from red r g b)))){*,:before,:after,::backdrop{--tw-translate-x:0;--tw-content:""}}}'
const BEFORE = '.xterm{cursor:text}'
const AFTER =
  '@layer base{a{color:red}}@property --tw-translate-x{syntax:"*";inherits:false;initial-value:0}'

describe('withoutPropertyFallback', () => {
  it('drops the fallback layer and keeps everything around it', () => {
    expect(withoutPropertyFallback(`${BEFORE}${FALLBACK}${AFTER}`)).toBe(`${BEFORE}${AFTER}`)
  })

  it('keeps a properties layer that holds anything besides the fallback', () => {
    const extended = FALLBACK.replace(/\}$/u, '.other{color:red}}')
    expect(withoutPropertyFallback(`${BEFORE}${extended}`)).toBe(`${BEFORE}${extended}`)
  })

  it('keeps an @supports test other than the old-browser one', () => {
    const other = '@layer properties{@supports (display:grid){a{--tw-x:0}}}'
    expect(withoutPropertyFallback(other)).toBe(other)
  })

  it('leaves a stylesheet without the layer as it is', () => {
    expect(withoutPropertyFallback(AFTER)).toBe(AFTER)
  })
})

// The renderer build fails on a stylesheet that has a properties layer: the plugin no longer drops
// Tailwind's fallback, in whatever shape it now has.
describe('hasPropertiesLayer', () => {
  it.each([
    ['the fallback the plugin did not drop', FALLBACK.replace(/\}$/u, '.other{color:red}}')],
    [
      'a layer the plugin does not match',
      '@layer properties{@supports (display:grid){a{--tw-x:0}}}',
    ],
    ['a layer spaced as unminified output is', '@layer  properties {\n  * { --tw-x: 0; }\n}'],
  ])('finds %s', (_what, layer) => {
    expect(hasPropertiesLayer(`${BEFORE}${layer}${AFTER}`)).toBe(true)
  })

  it('finds none once the plugin dropped it, nor in a layer order statement', () => {
    expect(hasPropertiesLayer(withoutPropertyFallback(`${BEFORE}${FALLBACK}${AFTER}`))).toBe(false)
    expect(hasPropertiesLayer('@layer properties,theme,base,components,utilities;')).toBe(false)
  })
})
