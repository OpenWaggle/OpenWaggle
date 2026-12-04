import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'
import { NAVIGATION_GRACE_MS, navigateToRow } from '../transcript-navigation'
import { TranscriptViewportController } from '../transcript-viewport-controller'
import { fakeViewport, rows } from './transcript-viewport.fixtures'

const CLIENT_HEIGHT = 500

/** Thirty 100px rows in a 500px viewport, read from the live end: scrollTop 2500. */
function atLiveEnd() {
  const viewport = fakeViewport(rows(30), CLIENT_HEIGHT)
  const controller = new TranscriptViewportController(viewport.geometry)
  controller.applyLayout()
  const scrollBy = vi.fn()
  const scroller = fromPartial<HTMLElement>({
    get scrollTop() {
      return viewport.scrollTop
    },
    clientHeight: CLIENT_HEIGHT,
    scrollBy,
  })
  return { viewport, controller, scroller, scrollBy }
}

describe('navigateToRow', () => {
  it('shows a row farther than one viewport at once, below the top fade', () => {
    const { viewport, controller, scroller, scrollBy } = atLiveEnd()

    expect(navigateToRow(controller, scroller, 'row-5', true)).toBeNull()

    expect(viewport.rowTop('row-5')).toBe(24)
    expect(scrollBy).not.toHaveBeenCalled()
  })

  it('keeps the row it showed in place while a reply streams below', () => {
    const { viewport, controller, scroller } = atLiveEnd()
    navigateToRow(controller, scroller, 'row-5', true)

    viewport.setRows([...rows(30), ['reply', 900]])
    controller.applyLayout()

    // Following the live end would have carried the reader back to the bottom.
    expect(viewport.rowTop('row-5')).toBe(24)
  })

  it('scrolls smoothly to a row within one viewport, and stops following the live end', () => {
    const { controller, scroller, scrollBy } = atLiveEnd()

    expect(navigateToRow(controller, scroller, 'row-22', true)).toBeNull()

    // row-22 is 300px above the viewport top and lands 24px below it.
    expect(scrollBy).toHaveBeenCalledWith({ top: -324, behavior: 'smooth' })
    expect(controller.isFollowing).toBe(false)
  })

  it('shows a near row at once when asked not to animate, as a scrub does', () => {
    const { viewport, controller, scroller, scrollBy } = atLiveEnd()

    navigateToRow(controller, scroller, 'row-22', false)

    expect(viewport.rowTop('row-22')).toBe(24)
    expect(scrollBy).not.toHaveBeenCalled()
  })

  it('leaves a reader at the live end following it when the row cannot move', () => {
    const { viewport, controller, scroller, scrollBy } = atLiveEnd()

    // The last row is 400px down and nothing below it can scroll it up.
    expect(navigateToRow(controller, scroller, 'row-29', true)).toBeNull()

    expect(scrollBy).not.toHaveBeenCalled()
    expect(controller.isFollowing).toBe(true)
    expect(viewport.rowTop('row-29')).toBe(400)
  })

  it('scrolls only as far as the content allows', () => {
    const { controller, scroller, scrollBy } = atLiveEnd()
    navigateToRow(controller, scroller, 'row-22', false)

    // row-27 would need 500px; 324px of content is left below the viewport.
    navigateToRow(controller, scroller, 'row-27', true)

    expect(scrollBy).toHaveBeenCalledWith({ top: 324, behavior: 'smooth' })
  })

  it('returns the navigation to wait for when the row is not mounted', () => {
    vi.useFakeTimers({ now: 1_000 })
    const { viewport, controller, scroller, scrollBy } = atLiveEnd()
    const before = viewport.scrollTop

    expect(navigateToRow(controller, scroller, 'older-row', true)).toEqual({
      position: { key: 'older-row', top: 24 },
      deadline: 1_000 + NAVIGATION_GRACE_MS,
      navigated: true,
    })

    expect(scrollBy).not.toHaveBeenCalled()
    expect(viewport.scrollTop).toBe(before)
    vi.useRealTimers()
  })
})
