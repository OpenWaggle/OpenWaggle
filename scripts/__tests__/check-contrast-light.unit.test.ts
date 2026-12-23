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
    ['an eight-digit hex', '#1a2e1acc'],
    ['a three-digit hex', '#132'],
    ['rgb()', 'rgb(26 46 26)'],
    ['a mix with a literal', 'color-mix(in srgb, #1a2e1a 50%, transparent)'],
    ['a colour name', 'darkgreen'],
    ['a colour name mixed with a token', 'color-mix(in srgb, white 50%, var(--color-bg))'],
  ])('counts %s in the default theme as a literal', (_form, dark) => {
    expect(CSS).toContain('--color-diff-stage-bg: #1a2e1a;')
    const css = withLight('  --color-diff-stage-bg: #dff0e2;\n', '').replace(
      '--color-diff-stage-bg: #1a2e1a;',
      `--color-diff-stage-bg: ${dark};`,
    )

    expect(check(css)).toEqual(['Light Appearance has no value for --color-diff-stage-bg'])
  })

  it.each([
    'color-mix(in srgb, var(--color-success) 20%, transparent)',
    'color-mix(in oklab shorter hue, var(--color-success), var(--color-bg))',
    'var(--color-success)',
    'transparent',
  ])('leaves %s, made of tokens alone, to follow them into light', (dark) => {
    expect(CSS).toContain('--color-diff-stage-bg: #1a2e1a;')
    const css = CSS.replace('--color-diff-stage-bg: #1a2e1a;', `--color-diff-stage-bg: ${dark};`)

    expect(check(withLightOf(css, '  --color-diff-stage-bg: #dff0e2;\n', ''))).toEqual([])
  })

  it('reports a light value copied from dark, and one that names no token', () => {
    expect(
      check(withLight('--color-diff-stage-bg: #dff0e2;', '--color-diff-stage-bg: #1A2E1A;')),
    ).toEqual([
      'Light Appearance repeats the dark value of --color-diff-stage-bg; a colour both share is a var() of another token in @theme static',
    ])
    expect(
      check(
        withLight(
          '--color-diff-stage-bg: #dff0e2;',
          '--color-diff-stage-bg: var(--color-nothing);',
        ),
      ),
    ).toEqual(['Light Appearance value of --color-diff-stage-bg names a token that does not exist'])
  })

  it.each(['#dff0e', 'notacolor', 'white', 'var(--color-success, #1a2e1a)'])(
    'reports the light value %s, which is no hex, colour function or var() of one token',
    (value) => {
      const css = withLight('--color-diff-stage-bg: #dff0e2;', `--color-diff-stage-bg: ${value};`)

      expect(check(css)).toEqual([
        `Light Appearance value of --color-diff-stage-bg must be a hex, a colour function or a var() of one token: ${value}`,
      ])
    },
  )

  it.each([
    '#dfe',
    '#dff0e2cc',
    'rgb(223 240 226)',
    'transparent',
    'var(--color-success)',
    'var(--color-diff-remove-num)',
    'color-mix(in srgb, var(--color-success) 20%, transparent)',
  ])('accepts the light value %s', (value) => {
    const css = withLight('--color-diff-stage-bg: #dff0e2;', `--color-diff-stage-bg: ${value};`)

    expect(check(css)).toEqual([])
  })

  it('reports a role whose light value is not a six-digit hex, which it cannot measure', () => {
    const issues = check(withLight('--color-text-muted: #5b626f;', '--color-text-muted: #5b6;'))

    expect(issues).toEqual([
      'Light Appearance value of --color-text-muted for textDim is not a six-digit hex',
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

    expect(issues).toContain('Light Appearance accent on background is 2.03:1; requires 4.5:1')
  })

  it('reports unreadable text on a filled accent', () => {
    expect(check(withLight('--color-on-accent: #2a1a00;', '--color-on-accent: #f4f5f7;'))).toEqual([
      'Light Appearance --color-on-accent on --color-accent-fill is 1.86:1; requires 4.5:1',
    ])
  })

  it('measures dark text on a filled accent from the dark block, which is what a dark window draws', () => {
    const css = withBlock(
      CSS,
      ':root[data-theme="dark"] {',
      '--color-bg: #141719;',
      '--color-bg: #f5a623;',
    )

    expect(check(css)).toEqual([
      'Dark Appearance --color-on-accent on --color-accent-fill is 1.00:1; requires 4.5:1',
    ])
  })

  it('keeps bright amber for fills and tells native controls the scheme', () => {
    const light = parseAppearanceVariables(CSS, 'light')

    expect(light?.get('--color-accent-fill')).toBe('#f5a623')
    expect(CSS.slice(CSS.indexOf(LIGHT_BLOCK))).toMatch(/^.*\n {2}color-scheme: light;/)
  })
})
