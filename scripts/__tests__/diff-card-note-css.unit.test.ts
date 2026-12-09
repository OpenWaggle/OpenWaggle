import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const GLOBALS_CSS_URL = new URL('../../src/renderer/src/styles/globals.css', import.meta.url)
const SELECTOR = ".diff-chrome [slot='header-filename-suffix']"

/*
 * The note beside the title of a diff card without lines. Pierre renders the filename-suffix
 * slot's content in a light-DOM `<div slot="header-filename-suffix">`, the flex item beside the
 * title, which only the app's stylesheet styles: Pierre's unsafeCSS would move every card onto its
 * custom-styles layout path. jsdom lays nothing out, so this pins the rule's text: the wrapper
 * starts from nothing and grows into what the title leaves (a shrink ratio still cut the title by
 * a sub-pixel), and nothing is said about the title.
 */
describe('the diff card note rule in globals.css', () => {
  it('gives the note only the room the file name leaves', () => {
    const css = readFileSync(GLOBALS_CSS_URL, 'utf8')
    const start = css.indexOf(`${SELECTOR} {`)
    expect(start).toBeGreaterThan(-1)
    const rule = css.slice(start, css.indexOf('}', start)).replace(/\s+/g, ' ')
    expect(rule).toBe(`${SELECTOR} { flex: 1 1 0; min-width: 0; `)
    expect(css).not.toContain('[data-title]')
  })
})
