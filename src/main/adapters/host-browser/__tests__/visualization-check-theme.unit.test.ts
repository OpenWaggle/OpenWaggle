import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  VISUALIZATION_THEME_TOKEN_MAP,
  VISUALIZATION_THEME_VALUES,
  visualizationCheckTheme,
} from '../visualization-check-theme'

const GLOBALS_CSS_PATH = 'src/renderer/src/styles/globals.css'
const GLOBALS_CSS = readFileSync(path.resolve(GLOBALS_CSS_PATH), 'utf8')

/** The custom properties a theme block of globals.css writes as literals. */
function themeBlock(appearance: 'light' | 'dark') {
  const start = GLOBALS_CSS.indexOf(`:root[data-theme="${appearance}"] {`)
  const end = GLOBALS_CSS.indexOf('\n}', start)
  const values = new Map<string, string>()
  for (const match of GLOBALS_CSS.slice(start, end).matchAll(/^\s*(--[\w-]+):\s*([^;]+);/gmu)) {
    const [, name, value] = match
    if (name !== undefined && value !== undefined) values.set(name, value.trim())
  }
  return values
}

describe("the Visualization check's theme", () => {
  it.each(['light', 'dark'] as const)(
    'holds the %s theme values of globals.css, the ones the window sends its frames',
    (appearance) => {
      const block = themeBlock(appearance)
      expect(block.size).toBeGreaterThan(10)
      for (const [token, value] of Object.entries(VISUALIZATION_THEME_VALUES[appearance])) {
        expect(`${appearance} ${token} ${block.get(token)}`).toBe(`${appearance} ${token} ${value}`)
      }
    },
  )

  it('sends every public variable the window sends, for the appearance asked', () => {
    const theme = visualizationCheckTheme('dark')
    expect(theme.colorScheme).toBe('dark')
    expect(theme.reducedMotion).toBe(false)
    expect(Object.keys(theme.variables)).toEqual(
      expect.arrayContaining(Object.keys(VISUALIZATION_THEME_TOKEN_MAP)),
    )
    expect(theme.variables['--background']).toBe(VISUALIZATION_THEME_VALUES.dark['--color-bg'])
    expect(visualizationCheckTheme('light').variables['--background']).toBe('#ffffff')
    expect(theme.variables['--font-size-base']).toBe('14px')
  })
})
