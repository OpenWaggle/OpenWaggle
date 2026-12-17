import { describe, expect, it } from 'vitest'
import { stripVTControlCharacters } from '../vt-control-characters'

const ESC = '\u001B'
const CSI = '\u009B'
const BEL = '\u0007'

describe('stripVTControlCharacters', () => {
  it.each([
    [
      'colours',
      `${ESC}[31mred${ESC}[39m and ${ESC}[1;32mbold green${ESC}[0m`,
      'red and bold green',
    ],
    ['cursor moves and erasing', `${ESC}[2K${ESC}[1Gworking${ESC}[?25l`, 'working'],
    ['an eight-bit CSI', `${CSI}33mamber${CSI}0m`, 'amber'],
    [
      'an OSC 8 link ended by BEL and by ST',
      `${ESC}]8;;https://example.com${BEL}site${ESC}]8;;${ESC}\\`,
      'site',
    ],
    ['a window title', `${ESC}]0;title${BEL}text`, 'text'],
    ['plain text', 'nothing to strip: 100% [ok] (done)', 'nothing to strip: 100% [ok] (done)'],
  ])('removes %s', (_name, input, expected) => {
    expect(stripVTControlCharacters(input)).toBe(expected)
  })

  it('strips every match when called again on other text', () => {
    expect(stripVTControlCharacters(`${ESC}[31ma${ESC}[0m`)).toBe('a')
    expect(stripVTControlCharacters(`${ESC}[31mb${ESC}[0m`)).toBe('b')
  })
})
