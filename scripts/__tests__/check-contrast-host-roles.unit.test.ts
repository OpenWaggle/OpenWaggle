import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { SOURCE_EXTENSION_THEME_CSS_VARIABLES } from '../../packages/extension-sdk/src/theme-data.js'
import { checkContrastGate } from '../check-contrast'
import {
  parseAppearanceVariables,
  parseLightCardVariables,
  parseThemeStaticVariables,
} from '../check-contrast-css'
import { hostRoleIssues } from '../check-contrast-host-roles'

const CSS = readFileSync(
  new URL('../../src/renderer/src/styles/globals.css', import.meta.url),
  'utf8',
)
const SOURCE = SOURCE_EXTENSION_THEME_CSS_VARIABLES.color
const CARD_SELECTOR = ':root[data-theme="light"] :is(.bg-bg-card, [data-surface="card"]) {'

function lightVariables(overrides: Record<string, string> = {}) {
  return new Map([
    ...parseThemeStaticVariables(CSS),
    ...(parseAppearanceVariables(CSS, 'light') ?? []),
    ...Object.entries(overrides),
  ])
}

/** What a card's descendants read in light: the light values with the card's own on top. */
function lightCardVariables(overrides: Record<string, string> = {}) {
  return new Map([
    ...lightVariables(),
    ...(parseLightCardVariables(CSS) ?? []),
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
    expect(
      hostRoleIssues('Light Appearance', lightVariables(), SOURCE, lightCardVariables()),
    ).toEqual([])
  })

  it('steps hover and wells down inside a light card, and leaves the page and dark as they are', () => {
    expect(parseLightCardVariables(CSS)).toEqual(
      new Map([
        ['--color-bg-hover', '#e4e7ec'],
        ['--color-bg-tertiary', '#e9ebef'],
      ]),
    )
    expect(lightVariables().get('--color-bg-hover')).toBe('#ebedf1')
    expect(darkVariables().get('--color-bg-card')).toBe('var(--color-bg)')
  })

  it('reports a text role under its floor on a hovered row in a card', () => {
    const card = lightCardVariables({ '--color-bg-hover': '#d0d4db' })

    expect(hostRoleIssues('Light Appearance', lightVariables(), SOURCE, card)).toContain(
      'Light Appearance on a card, textDim on --color-bg-hover is 4.13:1; requires 4.5:1',
    )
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

  it('reports a text role under its floor on the title bar', () => {
    const light = lightVariables({ '--color-bg-title-bar': '#d0d4db' })

    expect(hostRoleIssues('Light Appearance', light, SOURCE)).toContain(
      'Light Appearance textDim on --color-bg-title-bar is 4.13:1; requires 4.5:1',
    )
  })

  it.each([
    [
      'the off track as the card',
      { '--color-switch-track': 'var(--color-bg-card)' },
      {},
      'Light Appearance step --color-switch-track on --color-bg-card is 1.00:1; requires 1.3:1',
    ],
    [
      'the card as the page',
      { '--color-bg-card': 'var(--color-bg)' },
      {},
      'Light Appearance step --color-bg-card on --color-bg is 1.00:1; requires 1.1:1',
    ],
    [
      "a card's hover as the card",
      {},
      { '--color-bg-hover': '#f0f1f4' },
      'Light Appearance step --color-bg-hover in a card on --color-bg-card is 1.00:1; requires 1.08:1',
    ],
    [
      "a card's well as the card",
      {},
      { '--color-bg-tertiary': '#f0f1f4' },
      'Light Appearance step --color-bg-tertiary in a card on --color-bg-card is 1.00:1; requires 1.05:1',
    ],
  ])('reports a grey step that collapses: %s', (_case, page, card, issue) => {
    const light = lightVariables(page)
    const inCard = new Map([
      ...light,
      ...(parseLightCardVariables(CSS) ?? []),
      ...Object.entries(card),
    ])

    expect(hostRoleIssues('Light Appearance', light, SOURCE, inCard)).toContain(issue)
  })

  it('reports a card that resolves to no colour', () => {
    const light = lightVariables({ '--color-bg-card': 'var(--color-missing)' })

    expect(hostRoleIssues('Light Appearance', light, SOURCE)).toEqual([
      'Light Appearance --color-bg-card must resolve to hex',
    ])
  })

  it.each([
    ['is gone', '.card-removed {'],
    ['leaves out the opt-in boxes', ':root[data-theme="light"] .bg-bg-card {'],
    ['reaches past light', ':is(.bg-bg-card, [data-surface="card"]) {'],
  ])('fails the gate when the light card block %s', (_case, selector) => {
    const css = CSS.replace(CARD_SELECTOR, selector)

    expect(css).not.toBe(CSS)
    expect(checkContrastGate(css)).toContain(
      'Host stylesheet has no light hover for a card (:is(.bg-bg-card, [data-surface="card"]))',
    )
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
