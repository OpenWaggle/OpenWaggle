import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { SOURCE_EXTENSION_THEME_CSS_VARIABLES } from '../../packages/extension-sdk/src/theme-data.js'
import { checkContrastGate } from '../check-contrast'
import { parseAppearanceVariables, parseThemeStaticVariables } from '../check-contrast-css'
import { hostRoleIssues } from '../check-contrast-host-roles'

const CSS = readFileSync(
  new URL('../../src/renderer/src/styles/globals.css', import.meta.url),
  'utf8',
)
const SOURCE = SOURCE_EXTENSION_THEME_CSS_VARIABLES.color

function lightVariables(overrides: Record<string, string> = {}) {
  return new Map([
    ...parseThemeStaticVariables(CSS),
    ...(parseAppearanceVariables(CSS, 'light') ?? []),
    ...Object.entries(overrides),
  ])
}

function darkVariables(overrides: Record<string, string> = {}) {
  return new Map([
    ...parseThemeStaticVariables(CSS),
    ...(parseAppearanceVariables(CSS, 'dark') ?? []),
    ...Object.entries(overrides),
  ])
}

describe("the Host's own colour roles in the contrast gate", () => {
  it('passes the stylesheet as it is, in both Appearances', () => {
    expect(hostRoleIssues('Dark Appearance', darkVariables(), SOURCE)).toEqual([])
    expect(hostRoleIssues('Light Appearance', lightVariables(), SOURCE)).toEqual([])
  })

  it('keeps dark as it was: the new roles resolve to the colours dark drew before', () => {
    const dark = darkVariables()

    expect(dark.get('--color-accent-fill-dim')).toBe('var(--color-accent-dim)')
    expect(dark.get('--color-switch-thumb')).toBe('var(--color-text-primary)')
    expect(dark.get('--color-bg-card')).toBe('var(--color-bg)')
    expect(dark.get('--color-switch-track')).toBe('var(--color-bg-hover)')
    expect(dark.get('--color-bg-title-bar')).toBe('var(--color-bg)')
  })

  it('reports the thumb of a switch that is off under 3:1 on its track', () => {
    const light = lightVariables({ '--color-switch-track': '#8a93a3' })

    expect(hostRoleIssues('Light Appearance', light, SOURCE)).toEqual([
      'Light Appearance --color-text-tertiary on --color-switch-track is 2.01:1; requires 3:1',
    ])
  })

  it('reports text on the lower end of a filled accent under 4.5:1', () => {
    const light = lightVariables({ '--color-accent-fill-dim': '#8f5200' })

    expect(hostRoleIssues('Light Appearance', light, SOURCE)).toEqual([
      'Light Appearance --color-on-accent on --color-accent-fill-dim is 2.71:1; requires 4.5:1',
    ])
  })

  it('reports a text role under its floor on the card', () => {
    const light = lightVariables({ '--color-bg-card': '#d0d4db' })

    expect(hostRoleIssues('Light Appearance', light, SOURCE)).toContain(
      'Light Appearance textDim on --color-bg-card is 4.13:1; requires 4.5:1',
    )
  })

  it('reports a card that resolves to no colour', () => {
    const light = lightVariables({ '--color-bg-card': 'var(--color-missing)' })

    expect(hostRoleIssues('Light Appearance', light, SOURCE)).toEqual([
      'Light Appearance --color-bg-card must resolve to hex',
    ])
  })

  it('is part of the gate the check step runs', () => {
    const css = CSS.replace(
      '--color-accent-fill-dim: #e8961a;',
      '--color-accent-fill-dim: #8f5200;',
    )

    expect(checkContrastGate(css)).toContain(
      'Light Appearance --color-on-accent on --color-accent-fill-dim is 2.71:1; requires 4.5:1',
    )
  })
})
