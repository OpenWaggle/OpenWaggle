import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { contrastRatio, parseHexColor } from '../check-contrast-colors'
import { parseThemeStaticVariables } from '../check-contrast-css'

/**
 * The prompt rail's markers are the only part of the control a reader sees at rest (ADR 0075), so
 * each state clears the 3:1 floor ADR 0024 sets for a control's graphics. A marker is drawn with
 * an opacity over the transcript's surface, which `check:contrast` cannot see: it compares solid
 * colour roles.
 *
 * It reads the default theme's values, which are the dark Appearance, the only one the app ships.
 * A second Appearance needs its values checked here as well.
 */

const GLOBALS_CSS = readFileSync(
  new URL('../../src/renderer/src/styles/globals.css', import.meta.url),
  'utf8',
)
const NON_TEXT_CONTRAST_FLOOR = 3
const HEX_BASE = 16
const HEX_CHANNEL_LENGTH = 2
/** The transcript's surface, and the one a raised panel beside it uses. */
const SURFACES = ['--color-bg', '--color-bg-secondary'] as const
const ITEM = '.prompt-rail-item'
const MARKER_STATES = [
  ['at rest', `${ITEM}::before`],
  ['of a turn in view', `${ITEM}[aria-current="true"]::before`],
  ['pointed at', `${ITEM}[data-active]::before`],
] as const

const variables = parseThemeStaticVariables(GLOBALS_CSS)

function themeColour(name: string) {
  const value = variables.get(name)
  if (value === undefined) throw new Error(`No ${name} in the stylesheet's theme.`)
  return value
}

/** The declarations of the one rule with exactly this selector. */
function declarations(selector: string) {
  const start = GLOBALS_CSS.indexOf(`\n  ${selector} {`)
  if (start < 0) throw new Error(`No rule for ${selector}.`)
  return GLOBALS_CSS.slice(start, GLOBALS_CSS.indexOf('}', start))
}

function declared(selector: string, property: string) {
  return new RegExp(`\\n\\s*${property}:\\s*([^;]+);`).exec(declarations(selector))?.[1]
}

/** A marker's colour is its own rule's, or else the button's, which it paints as currentColor. */
function markerColour(selector: string) {
  const value = declared(selector, 'color') ?? declared(ITEM, 'color')
  const name = /^var\((--[a-z-]+)\)$/.exec(value ?? '')?.[1]
  if (name === undefined) throw new Error(`${selector} has no theme colour.`)
  return themeColour(name)
}

function markerOpacity(selector: string) {
  const opacity = Number(declared(selector, 'opacity'))
  if (!(opacity > 0 && opacity <= 1)) throw new Error(`${selector} has no opacity.`)
  return opacity
}

/** What `colour` at `opacity` looks like over `surface`. */
function over(colour: string, opacity: number, surface: string) {
  const front = parseHexColor(colour)
  const back = parseHexColor(surface)
  const channel = (top: number, bottom: number) =>
    Math.round(opacity * top + (1 - opacity) * bottom)
      .toString(HEX_BASE)
      .padStart(HEX_CHANNEL_LENGTH, '0')
  return `#${channel(front.red, back.red)}${channel(front.green, back.green)}${channel(front.blue, back.blue)}`
}

function markerContrast(selector: string, surfaceName: string) {
  const surface = themeColour(surfaceName)
  return contrastRatio(over(markerColour(selector), markerOpacity(selector), surface), surface)
}

describe('prompt rail marker contrast', () => {
  it.each(
    MARKER_STATES.flatMap(([state, selector]) =>
      SURFACES.map((surface) => [state, surface, selector] as const),
    ),
  )('keeps a marker %s at 3:1 or more on %s', (_state, surface, selector) => {
    expect(markerContrast(selector, surface)).toBeGreaterThanOrEqual(NON_TEXT_CONTRAST_FLOOR)
  })

  it('makes each state stand out more than the one before it', () => {
    const contrasts = MARKER_STATES.map(([, selector]) => markerContrast(selector, '--color-bg'))

    expect(contrasts).toEqual([...new Set(contrasts)].sort((first, second) => first - second))
  })

  it('reads the opacity Codex uses as under the floor, so the check can fail', () => {
    const codexAtRest = 0.4
    const surface = themeColour('--color-bg')

    expect(
      contrastRatio(over(markerColour(`${ITEM}::before`), codexAtRest, surface), surface),
    ).toBeLessThan(NON_TEXT_CONTRAST_FLOOR)
  })
})
