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

/** A stylesheet with one declaration of the block that `opening` starts replaced. */
function withBlock(css: string, opening: string, declaration: string, replacement: string) {
  const start = css.indexOf(opening)
  const end = css.indexOf('\n}', start)
  const block = css.slice(start, end)
  expect(block).toContain(declaration)
  return css.slice(0, start) + block.replace(declaration, replacement) + css.slice(end)
}

function withLightOf(css: string, declaration: string, replacement: string) {
  return withBlock(css, LIGHT_BLOCK, declaration, replacement)
}

function withLight(declaration: string, replacement: string) {
  return withLightOf(CSS, declaration, replacement)
}

/** The stylesheet with another light value for the staged-line ground, a colour no role reads. */
function withLightValue(value: string) {
  return withLight('--color-diff-stage-bg: #dff0e2;', `--color-diff-stage-bg: ${value};`)
}

/** The stylesheet with another default value for the same token. */
function withTheme(value: string) {
  return withBlock(
    CSS,
    '@theme static {',
    '--color-diff-stage-bg: #1a2e1a;',
    `--color-diff-stage-bg: ${value};`,
  )
}

function check(css: string) {
  return checkLightAppearance(css, SOURCE_EXTENSION_THEME_CSS_VARIABLES.color)
}

describe('the light Appearance in the contrast gate', () => {
  it('passes the stylesheet as it is, through the gate the check step runs', () => {
    expect(check(CSS)).toEqual([])
    expect(checkContrastGate(CSS)).toEqual([])
  })

  it('is part of the gate the check step runs', () => {
    expect(checkContrastGate(withLight('  --color-diff-stage-bg: #dff0e2;\n', ''))).toEqual([
      'Light Appearance has no value for --color-diff-stage-bg',
    ])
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

  it('reports an override that is only a comment', () => {
    const commented = withLight(
      '  --color-diff-stage-bg: #dff0e2;',
      '  /* --color-diff-stage-bg: #dff0e2; */',
    )

    expect(check(commented)).toEqual(['Light Appearance has no value for --color-diff-stage-bg'])
  })

  it.each([
    '#1a2e1acc',
    '#132',
    'rgb(26 46 26)',
    'darkgreen',
    'color-mix(in srgb, white 50%, var(--color-bg))',
    'color-mix(in srgb, #1a2e1a 50%, transparent)',
    'color-mix(in oklab, var(--color-success) 20%, transparent)',
    'var(--color-success, transparent)',
  ])('refuses %s in the default theme, a form it does not read', (dark) => {
    expect(check(withTheme(dark))).toEqual([
      `--color-diff-stage-bg in @theme static is ${dark}; the gate reads a six-digit hex, a var() of one token, or a color-mix in srgb of one token with transparent`,
    ])
  })

  it.each([
    'var(--color-success)',
    'color-mix(in srgb, var(--color-success) 20%, transparent)',
    'color-mix(\n    in srgb,\n    var(--color-success) 12.5%,\n    transparent\n  )',
  ])('leaves %s, made of one token, to follow it into light', (dark) => {
    const withoutOverride = withLightOf(withTheme(dark), '  --color-diff-stage-bg: #dff0e2;\n', '')

    expect(check(withoutOverride)).toEqual([])
  })

  it('reports a default theme colour whose token is missing, is itself, or holds no colour', () => {
    const message =
      '--color-diff-stage-bg in @theme static names a token that does not exist, holds no colour, or leads back to itself'

    expect(check(withTheme('var(--color-nothing)'))).toEqual([message])
    expect(check(withTheme('var(--color-diff-stage-bg)'))).toEqual([message])
    expect(check(withTheme('color-mix(in srgb, var(--color-nothing) 40%, transparent)'))).toEqual([
      message,
    ])
    expect(
      check(withTheme('color-mix(in srgb, var(--color-diff-stage-bg) 40%, transparent)')),
    ).toEqual([message])
    // --spacing is a length: a browser draws a colour made of it as no colour.
    expect(check(withTheme('var(--spacing)'))).toEqual([message])
    expect(check(withTheme('color-mix(in srgb, var(--spacing) 40%, transparent)'))).toEqual([
      message,
    ])
  })

  it('reports a light value copied from dark, whatever its case', () => {
    expect(check(withLightValue('#1A2E1A'))).toEqual([
      'Light Appearance repeats the dark value of --color-diff-stage-bg; a colour both share is a var() of another token in @theme static',
    ])
  })

  it('reports a light value whose token is missing, is itself, or holds no colour', () => {
    const message =
      'Light Appearance value of --color-diff-stage-bg names a token that does not exist, holds no colour, or leads back to itself'

    expect(check(withLightValue('var(--color-nothing)'))).toEqual([message])
    expect(check(withLightValue('var(--color-diff-stage-bg)'))).toEqual([message])
    expect(check(withLightValue('var(--spacing)'))).toEqual([message])
  })

  it('follows a light value through a tint of the default theme to a missing token', () => {
    const tint = '--color-diff-remove-num: color-mix(in srgb, var(--color-error) 40%, transparent);'
    const css = withLightValue('var(--color-diff-remove-num)').replace(
      tint,
      '--color-diff-remove-num: color-mix(in srgb, var(--color-nothing) 40%, transparent);',
    )

    expect(CSS).toContain(tint)
    expect(check(css)).toEqual([
      '--color-diff-remove-num in @theme static names a token that does not exist, holds no colour, or leads back to itself',
      'Light Appearance value of --color-diff-stage-bg names a token that does not exist, holds no colour, or leads back to itself',
    ])
  })

  it.each([
    '#dff0e',
    '#dfe',
    '#dff0e2cc',
    'notacolor',
    'white',
    'transparent',
    'rgb(223 240 226)',
    'rgb(1 2 3) var(--color-bg)',
    'var(--color-success, #1a2e1a)',
  ])('refuses the light value %s, which is no six-digit hex or var() of one token', (value) => {
    expect(check(withLightValue(value))).toEqual([
      `Light Appearance value of --color-diff-stage-bg must be a six-digit hex or a var() of one token: ${value}`,
    ])
  })

  it.each([
    '#DFF0E2',
    'var(--color-success)',
    'var( --color-diff-add-bg )',
    'var(--color-diff-remove-num)',
  ])('accepts the light value %s', (value) => {
    expect(check(withLightValue(value))).toEqual([])
  })

  it('reports a light value for a token the default theme does not declare', () => {
    const css = withLight('--color-diff-stage-bg: #dff0e2;', '--color-diff-staged-bg: #dff0e2;')

    expect(check(css)).toEqual([
      'Light Appearance has no value for --color-diff-stage-bg',
      'Light Appearance sets --color-diff-staged-bg, which @theme static does not declare',
    ])
  })

  it('reports a role that resolves to a tint, which it cannot measure', () => {
    const tint = '--color-text-muted: var(--color-diff-remove-num);'

    expect(check(withLight('--color-text-muted: #5b626f;', tint))).toEqual([
      'Light Appearance value of --color-text-muted for textDim is not a six-digit hex',
    ])
  })

  it('reports a text role under 4.5:1 on a hovered and on a selected row', () => {
    // #656d7b is 4.8:1 on the sidebar, where a row rests.
    expect(
      check(withLight('--color-text-muted: #5b626f;', '--color-text-muted: #656d7b;')),
    ).toEqual([
      'Light Appearance on a card, textDim on --color-bg-hover is 4.21:1; requires 4.5:1',
      'Light Appearance on a card, textDim on --color-bg-tertiary is 4.37:1; requires 4.5:1',
      'Light Appearance textDim on surfaceHover is 4.45:1; requires 4.5:1',
      'Light Appearance textDim on surfaceActive is 3.91:1; requires 4.5:1',
    ])
  })

  it('reports bright amber as light accent text', () => {
    const issues = check(withLight('--color-accent: #8f5200;', '--color-accent: #f5a623;'))

    expect(issues).toContain('Light Appearance accent on background is 2.03:1; requires 4.5:1')
  })

  it('reports unreadable text on a filled accent', () => {
    expect(check(withLight('--color-on-accent: #2a1a00;', '--color-on-accent: #f4f5f7;'))).toEqual([
      'Light Appearance --color-on-accent on --color-accent-fill is 1.86:1; requires 4.5:1',
      'Light Appearance --color-on-accent on --color-accent-fill-dim is 2.19:1; requires 4.5:1',
    ])
  })

  it('measures dark text on a filled accent from the dark block, which is what a dark window draws', () => {
    const css = withBlock(
      CSS,
      ':root[data-theme="dark"] {',
      '--color-bg: #141719;',
      '--color-bg: #141719;\n  --color-on-accent: #f5a623;',
    )

    expect(check(css)).toEqual([
      'Dark Appearance --color-on-accent on --color-accent-fill is 1.00:1; requires 4.5:1',
      'Dark Appearance --color-on-accent on --color-accent-fill-dim is 1.40:1; requires 4.5:1',
    ])
  })

  it('keeps bright amber for fills and tells native controls the scheme', () => {
    const light = parseAppearanceVariables(CSS, 'light')

    expect(light?.get('--color-accent-fill')).toBe('#f5a623')
    expect(CSS.slice(CSS.indexOf(LIGHT_BLOCK))).toMatch(/^.*\n {2}color-scheme: light;/)
  })
})
