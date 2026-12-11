import { describe, expect, it } from 'vitest'
import { fitToolbar, type ToolbarFitInput } from '../workspace-toolbar-fit'

// The widths of the editor toolbar at 100% interface scale, in CSS pixels.
const WIDTHS = new Map([
  ['language', 24],
  ['overflow', 24],
  ['wrap', 24],
  ['encoding', 53],
  ['preview', 80],
  ['recovery', 190],
  ['edit', 65],
  ['status', 70],
  ['lineEnding', 20],
  ['indent', 70],
])

function fitIn(available: number, overrides: Partial<ToolbarFitInput> = {}) {
  return fitToolbar({
    fixed: ['language', 'edit'],
    movable: ['encoding', 'wrap'],
    status: ['status', 'lineEnding', 'indent'],
    widths: WIDTHS,
    available,
    controlGap: 4,
    statusGap: 6,
    ...overrides,
  })
}

describe('fitToolbar', () => {
  it('shows every control and all the status text when there is room', () => {
    const result = fitIn(600)

    expect(result.overflowed).toEqual([])
    expect(result.compactEdit).toBe(false)
    expect([...result.status]).toEqual(['status', 'lineEnding', 'indent'])
  })

  it('lets the status text give way part by part before any control moves', () => {
    // The four controls take 53 + 24 + 24 + 65 + 3 * 4 = 178.
    expect([...fitIn(178 + 6 + 70 + 6 + 20).status]).toEqual(['status', 'lineEnding'])
    expect([...fitIn(178 + 6 + 70).status]).toEqual(['status'])
    const tight = fitIn(178)

    expect([...tight.status]).toEqual([])
    expect(tight.overflowed).toEqual([])
  })

  it('moves the encoding first, then the word wrap, into the overflow menu', () => {
    // Without the encoding: language, wrap, overflow, edit = 24 + 24 + 24 + 65 + 3 * 4 = 149.
    expect(fitIn(177).overflowed).toEqual(['encoding'])
    expect(fitIn(148).overflowed).toEqual(['encoding', 'wrap'])
  })

  it('shows the Edit button as an icon when the controls alone do not fit', () => {
    // Language, overflow and edit with its label: 24 + 24 + 65 + 2 * 4 = 121.
    const result = fitIn(120)

    expect(result.overflowed).toEqual(['encoding', 'wrap'])
    expect(result.compactEdit).toBe(true)
    expect([...result.status]).toEqual([])
  })

  it('keeps the recovery actions in the row longest of the movable controls', () => {
    const result = fitIn(340, {
      movable: ['encoding', 'wrap', 'preview', 'recovery'],
    })

    expect(result.overflowed).toEqual(['encoding', 'wrap', 'preview'])
  })

  it('never lists a control twice or loses one', () => {
    const movable = ['encoding', 'wrap', 'preview', 'recovery']
    for (let available = 100; available <= 700; available += 7) {
      const result = fitIn(available, { movable })
      const inline = movable.filter((key) => !result.overflowed.includes(key))

      expect([...result.overflowed, ...inline].toSorted()).toEqual(movable.toSorted())
      expect(result.overflowed).toEqual(movable.slice(0, result.overflowed.length))
    }
  })
})
