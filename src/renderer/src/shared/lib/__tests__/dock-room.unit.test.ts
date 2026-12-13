import { describe, expect, it } from 'vitest'
import { noticeRoom } from '../dock-room'

/** The smallest pop-out at 100% with touch: a 4.5rem notice, its title and a line, or its title. */
const ROOMS = { full: 72, line: 63, title: 41 }

// The order in which a short chat gives up room while a request is open and a notice shows.
describe('noticeRoom', () => {
  it('keeps the notice whole where the opened card and the folded line fit beside it', () => {
    expect(noticeRoom({ space: 302, pinned: 176, line: 54 }, ROOMS)).toBe('full')
  })

  it('takes the notice to its title and one line before the folded line stops pinning', () => {
    // 222 less 72 leaves 150, short of 100 and 54; less 63 leaves 159, which holds them both.
    expect(noticeRoom({ space: 222, pinned: 100, line: 54 }, ROOMS)).toBe('line')
    // 159 holds 150 but not the line as well: the line stops pinning, and the notice keeps its line.
    expect(noticeRoom({ space: 222, pinned: 150, line: 54 }, ROOMS)).toBe('line')
  })

  it('gives up the line of the notice last, where the card does not fit beside it', () => {
    expect(noticeRoom({ space: 222, pinned: 176, line: 54 }, ROOMS)).toBe('title')
  })

  it('takes the notice to its title where the card does not fit beside its one line, with no folded line', () => {
    expect(noticeRoom({ space: 222, pinned: 150, line: 0 }, ROOMS)).toBe('full')
    expect(noticeRoom({ space: 222, pinned: 155, line: 0 }, ROOMS)).toBe('line')
    expect(noticeRoom({ space: 222, pinned: 160, line: 0 }, ROOMS)).toBe('title')
  })
})
