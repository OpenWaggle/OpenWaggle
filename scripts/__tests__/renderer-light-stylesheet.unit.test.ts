import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parseAppearanceVariables, parseThemeStaticVariables } from '../check-contrast-css'

const CSS = readFileSync(
  new URL('../../src/renderer/src/styles/globals.css', import.meta.url),
  'utf8',
)

/** The declarations of the first rule whose selector is exactly `selector`, read as the gate does. */
function ruleBody(selector: string) {
  const opening = `\n${selector} {\n`
  const start = CSS.indexOf(opening)
  expect(start, `globals.css has a "${selector}" rule`).toBeGreaterThan(-1)
  return CSS.slice(start + opening.length, CSS.indexOf('\n}', start))
}

describe('the light Appearance in the renderer stylesheet (ADR 0105)', () => {
  it('names the dark lockup in the lockup rule and the light lockup in the light one', () => {
    const dark = ruleBody('.brand-lockup')
    const light = ruleBody(':root[data-theme="light"] .brand-lockup')

    expect(dark).toContain('url("../assets/openwaggle-lockup.png")')
    expect(dark).not.toContain('openwaggle-lockup-light.png')
    expect(light).toContain('background-image: url("../assets/openwaggle-lockup-light.png")')
  })

  it('draws the dark-ground shadows at full strength by default and lighter in light', () => {
    const theme = parseThemeStaticVariables(CSS)

    expect(theme.has('--shadow-strength')).toBe(false)
    expect(parseAppearanceVariables(CSS, 'dark')?.has('--shadow-strength') ?? false).toBe(false)
    // Each alpha of each shadow reads it: two in the dock shadow, one in the notice.
    const strengthReads = (shadow: string) =>
      theme.get(shadow)?.split('var(--shadow-strength, 1)').length ?? 0
    expect(strengthReads('--shadow-composer-dock') - 1).toBe(2)
    expect(strengthReads('--shadow-notice') - 1).toBe(1)
    expect(parseAppearanceVariables(CSS, 'light')?.get('--shadow-strength')).toBe('0.16')
  })

  it('gives a white box inside a card the hover and well of the page back', () => {
    const page = ruleBody(':root[data-theme="light"] [data-surface="page"]')
    const light = parseAppearanceVariables(CSS, 'light')

    for (const name of ['--color-bg-hover', '--color-bg-tertiary']) {
      expect(page).toContain(`${name}: ${light?.get(name) ?? 'missing'};`)
    }
  })
})
