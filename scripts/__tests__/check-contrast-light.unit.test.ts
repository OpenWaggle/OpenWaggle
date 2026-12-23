import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { SOURCE_EXTENSION_THEME_CSS_VARIABLES } from '../../packages/extension-sdk/src/theme-data.js'
import { checkContrastGate } from '../check-contrast'
import { parseAppearanceVariables } from '../check-contrast-css'
import { checkLightAppearance } from '../check-contrast-light'

const CSS = readFileSync(
  new URL('../../src/renderer/src/styles/globals.css', import.meta.url),
  'utf8',
)
const LIGHT_BLOCK = ':root[data-theme="light"] {'

/** The stylesheet with one declaration of its light block replaced. */
function withLight(declaration: string, replacement: string) {
  const start = CSS.indexOf(LIGHT_BLOCK)
  const end = CSS.indexOf('\n}', start)
  const block = CSS.slice(start, end)
  expect(block).toContain(declaration)
  return CSS.slice(0, start) + block.replace(declaration, replacement) + CSS.slice(end)
}

function check(css: string) {
  return checkLightAppearance(css, SOURCE_EXTENSION_THEME_CSS_VARIABLES.color)
}

describe('the light Appearance in the contrast gate', () => {
  it('passes the stylesheet as it is, through the gate the check step runs', () => {
    expect(check(CSS)).toEqual([])
    expect(checkContrastGate(CSS)).toEqual([])
  })

  it('reports a stylesheet with no light block', () => {
    expect(check(CSS.replace(LIGHT_BLOCK, ':root[data-theme="sepia"] {'))).toEqual([
      'Host stylesheet has no light Appearance block',
    ])
  })

  it('reports a literal colour of the default theme that light leaves dark', () => {
    expect(check(withLight('  --color-diff-stage-bg: #dff0e2;\n', ''))).toEqual([
      'Light Appearance has no value for --color-diff-stage-bg',
    ])
  })

  it('reports a text role under 4.5:1 on a hovered and on a selected row', () => {
    // #656d7b is 4.8:1 on the sidebar, where a row rests.
    expect(
      check(withLight('--color-text-muted: #5b626f;', '--color-text-muted: #656d7b;')),
    ).toEqual([
      'Light Appearance textDim on surfaceHover is 4.29:1; requires 4.5:1',
      'Light Appearance textDim on surfaceActive is 3.91:1; requires 4.5:1',
    ])
  })

  it('reports bright amber as light accent text', () => {
    const issues = check(withLight('--color-accent: #8f5200;', '--color-accent: #f5a623;'))

    expect(issues).toContain('Light Appearance accent on surface is 2.03:1; requires 4.5:1')
  })

  it('reports unreadable text on a filled accent', () => {
    expect(check(withLight('--color-on-accent: #2a1a00;', '--color-on-accent: #f4f5f7;'))).toEqual([
      'Light Appearance --color-on-accent on --color-accent-fill is 1.86:1; requires 4.5:1',
    ])
  })

  it('keeps bright amber for fills and tells native controls the scheme', () => {
    const light = parseAppearanceVariables(CSS, 'light')

    expect(light?.get('--color-accent-fill')).toBe('#f5a623')
    expect(CSS.slice(CSS.indexOf(LIGHT_BLOCK))).toMatch(/^.*\n {2}color-scheme: light;/)
  })
})
