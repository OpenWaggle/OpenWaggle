import { describe, expect, it } from 'vitest'
import { needsYouFigure } from '../needs-you-figure'

describe('needsYouFigure', () => {
  it('adds the requests waiting on the review to the issues assigned, and splits them in words', () => {
    expect(needsYouFigure({ count: 3, capped: false }, { count: 2, capped: false })).toEqual({
      count: 5,
      capped: false,
      text: '5',
      label: '3 pull requests need your review · 2 issues assigned to you',
    })
  })

  it('names one of each in the singular, and leaves out a part that is zero', () => {
    expect(needsYouFigure({ count: 1, capped: false }, { count: 1, capped: false })?.label).toBe(
      '1 pull request needs your review · 1 issue assigned to you',
    )
    expect(needsYouFigure({ count: 0, capped: false }, { count: 4, capped: false })?.label).toBe(
      '4 issues assigned to you',
    )
  })

  it('counts a part that is not known yet as nothing', () => {
    expect(needsYouFigure(null, { count: 2, capped: false })?.text).toBe('2')
    expect(needsYouFigure({ count: 2, capped: false }, null)?.text).toBe('2')
  })

  it('says "at least" when either part does', () => {
    const figure = needsYouFigure({ count: 20, capped: true }, { count: 2, capped: false })
    expect(figure?.text).toBe('22+')
    expect(figure?.label).toBe('20+ pull requests need your review · 2 issues assigned to you')
  })

  it('is null when nothing waits or nothing is known', () => {
    expect(needsYouFigure(null, null)).toBeNull()
    expect(needsYouFigure({ count: 0, capped: false }, { count: 0, capped: false })).toBeNull()
  })
})
