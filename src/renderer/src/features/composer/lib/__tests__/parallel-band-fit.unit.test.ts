import { describe, expect, it } from 'vitest'
import { visibleModelChips } from '../parallel-band-fit'

/** The composer is about 680px wide at most, which leaves its band 652px (measured in the app). */
const USUAL_BAND = 652

describe('visibleModelChips', () => {
  it('shows every chip while the band has no width yet', () => {
    expect(visibleModelChips(0, 9)).toBe(9)
  })

  it.each([0, 1, 2, 3])('fits %i models in one line at the usual composer width', (count) => {
    expect(visibleModelChips(USUAL_BAND, count)).toBe(count)
  })

  it.each([4, 5, 16])('keeps three chips and folds the rest of %i into "+N"', (count) => {
    expect(visibleModelChips(USUAL_BAND, count)).toBe(3)
  })

  it('shows more chips as the band widens and fewer as it narrows', () => {
    expect(visibleModelChips(1000, 6)).toBe(6)
    expect(visibleModelChips(500, 3)).toBe(1)
    expect(visibleModelChips(300, 3)).toBe(0)
  })
})
