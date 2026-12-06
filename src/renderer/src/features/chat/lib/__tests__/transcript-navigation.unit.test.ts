import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { NAVIGATION_GRACE_MS, navigateToRow, TranscriptGlide } from '../transcript-navigation'
import { TranscriptViewportController } from '../transcript-viewport-controller'
import { fakeViewport, rows } from './transcript-viewport.fixtures'

const CLIENT_HEIGHT = 500

afterEach(() => vi.useRealTimers())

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
  const glide = new TranscriptGlide()
  return {
    viewport,
    controller,
    scroller,
    scrollBy,
    glide,
    /** A press on the rail, as the viewport session passes it on. */
    navigate: (key: string, smooth: boolean) =>
      navigateToRow(controller, scroller, key, smooth, glide),
    /** The browser moves the view and reports it, as it does once a frame of a smooth scroll. */
    step: (scrollTop: number) => {
      viewport.userScrollTo(scrollTop)
      if (!glide.track(controller)) controller.handleScroll()
    },
    /** A commit or a resize: the session lays the viewport out again. */
    layout: () => {
      if (!glide.track(controller)) controller.applyLayout()
    },
    /** The browser reports the end of a scroll. */
    scrollEnd: () => {
      if (glide.scrollEnded(controller)) controller.applyLayout()
    },
  }
}

describe('navigateToRow', () => {
  it('shows a row farther than one viewport at once, below the top fade', () => {
    const { viewport, navigate, scrollBy } = atLiveEnd()

    expect(navigate('row-5', true)).toBeNull()

    expect(viewport.rowTop('row-5')).toBe(24)
    expect(scrollBy).not.toHaveBeenCalled()
  })

  it('keeps the row it showed in place while a reply streams below', () => {
    const { viewport, controller, navigate } = atLiveEnd()
    navigate('row-5', true)

    viewport.setRows([...rows(30), ['reply', 900]])
    controller.applyLayout()

    // Following the live end would have carried the reader back to the bottom.
    expect(viewport.rowTop('row-5')).toBe(24)
  })

  it('scrolls smoothly to a row within one viewport, and stops following the live end', () => {
    const { controller, navigate, scrollBy } = atLiveEnd()

    expect(navigate('row-22', true)).toBeNull()

    // row-22 is 300px above the viewport top and lands 24px below it.
    expect(scrollBy).toHaveBeenCalledWith({ top: -324, behavior: 'smooth' })
    expect(controller.isFollowing).toBe(false)
  })

  it('shows a near row at once when asked not to animate, as a scrub does', () => {
    const { viewport, navigate, scrollBy } = atLiveEnd()

    navigate('row-22', false)

    expect(viewport.rowTop('row-22')).toBe(24)
    expect(scrollBy).not.toHaveBeenCalled()
  })

  it('leaves a reader at the live end following it when the row cannot move', () => {
    const { viewport, controller, navigate, scrollBy } = atLiveEnd()

    // The last row is 400px down and nothing below it can scroll it up.
    expect(navigate('row-29', true)).toBeNull()

    expect(scrollBy).not.toHaveBeenCalled()
    expect(controller.isFollowing).toBe(true)
    expect(viewport.rowTop('row-29')).toBe(400)
  })

  it('scrolls only as far as the content allows', () => {
    const { navigate, scrollBy } = atLiveEnd()
    navigate('row-22', false)

    // row-27 would need 500px; 324px of content is left below the viewport.
    navigate('row-27', true)

    expect(scrollBy).toHaveBeenCalledWith({ top: 324, behavior: 'smooth' })
  })

  it('returns the navigation to wait for when the row is not mounted', () => {
    vi.useFakeTimers({ now: 1_000 })
    const { viewport, navigate, scrollBy } = atLiveEnd()
    const before = viewport.scrollTop

    expect(navigate('older-row', true)).toEqual({
      position: { key: 'older-row', top: 24 },
      deadline: 1_000 + NAVIGATION_GRACE_MS,
      navigated: true,
    })

    expect(scrollBy).not.toHaveBeenCalled()
    expect(viewport.scrollTop).toBe(before)
  })
})

/**
 * A smooth scroll is the browser's: these stand in for it with the steps it reports, and check that
 * the controller writes nothing while it runs. A write stops a smooth scroll where it is (issue 591).
 */
describe('a glide to a row', () => {
  /** row-24 is 100px above the viewport top at the live end (scrollTop 2500) and lands at 2376. */
  const LANDED = 2376

  it('is left alone when its first step is under a pixel, the echo of the last write', () => {
    const { viewport, controller, navigate, step, layout } = atLiveEnd()
    navigate('row-24', true)
    // The press commits before the browser has moved anything.
    layout()

    step(2499.3)
    // The commit that first scroll event causes.
    layout()

    expect(viewport.scrollTop).toBe(2499.3)
    expect(controller.isFollowing).toBe(false)
  })

  it('is left alone by a layout that runs before the browser reports a step', () => {
    const { viewport, navigate, layout } = atLiveEnd()
    navigate('row-24', true)

    viewport.userScrollTo(2460)
    layout()

    expect(viewport.scrollTop).toBe(2460)
  })

  it('anchors the row where it landed, so a reply streaming below does not carry it away', () => {
    const { viewport, controller, navigate, step, layout, scrollEnd } = atLiveEnd()
    navigate('row-24', true)
    for (const scrollTop of [2499.3, 2498.8, 2470, 2400, LANDED]) {
      step(scrollTop)
      layout()
    }
    scrollEnd()

    expect(controller.mode).toEqual({ kind: 'anchored', key: 'row-24', top: 24 })

    viewport.setRows([...rows(30), ['reply', 900]])
    controller.applyLayout()

    expect(viewport.rowTop('row-24')).toBe(24)
  })

  it('follows the live end again when it ends there', () => {
    const { viewport, controller, navigate, step, scrollEnd } = atLiveEnd()
    navigate('row-22', false)

    // row-27 cannot reach the top: the glide stops at the end of the content.
    navigate('row-27', true)
    step(2300)
    expect(controller.isFollowing).toBe(false)
    step(viewport.maxScrollTop())
    scrollEnd()

    expect(controller.isFollowing).toBe(true)
  })

  it('is not ended by the end of an earlier scroll, reported after it started', () => {
    const { viewport, controller, glide, navigate, step, layout, scrollEnd } = atLiveEnd()
    navigate('row-24', true)

    // The write that followed the live end just before the press reports its end a frame late.
    scrollEnd()
    step(2499.3)
    layout()

    expect(glide.track(controller)).toBe(true)
    expect(viewport.scrollTop).toBe(2499.3)
  })

  it('puts the row where it was asked for at once when rows mount above it', () => {
    const { viewport, controller, navigate, step, layout, scrollEnd } = atLiveEnd()
    navigate('row-24', true)
    step(2450)

    // The window grows upward: the position the browser is heading for is no longer the row's.
    viewport.setRows([['earlier', 1000], ...rows(30)])
    layout()

    expect(viewport.rowTop('row-24')).toBe(24)
    // A browser that moved on regardless is brought back: the row is held, not followed.
    step(viewport.scrollTop - 30)
    expect(viewport.rowTop('row-24')).toBe(24)
    scrollEnd()
    expect(controller.mode).toEqual({ kind: 'anchored', key: 'row-24', top: 24 })
  })

  it('goes on when the content below the row grows', () => {
    const { viewport, navigate, step, layout } = atLiveEnd()
    navigate('row-24', true)
    step(2450)

    viewport.setRows([...rows(30), ['reply', 900]])
    layout()

    expect(viewport.scrollTop).toBe(2450)
  })

  it('starts a second glide from where the first has reached', () => {
    const { viewport, glide, navigate, step, scrollBy, scrollEnd } = atLiveEnd()
    navigate('row-24', true)
    step(2450)

    // The session ends a glide before it starts another.
    glide.end()
    navigate('row-23', true)

    // row-23 is 150px above the viewport top by now.
    expect(scrollBy).toHaveBeenLastCalledWith({ top: -174, behavior: 'smooth' })
    step(2276)
    scrollEnd()
    expect(viewport.rowTop('row-23')).toBe(24)
  })

  it('hands the view back to the reader who scrolls during it', () => {
    const { viewport, controller, glide, navigate, step } = atLiveEnd()
    navigate('row-24', true)
    step(2450)

    glide.end()
    step(2000)

    // The first row in view, where the reader stopped: the glide's row is no longer held.
    expect(controller.mode).toEqual({ kind: 'anchored', key: 'row-20', top: 0 })
    expect(viewport.scrollTop).toBe(2000)
  })

  it('measures the reader’s next move from where it left the view', () => {
    const { controller, glide, navigate, step } = atLiveEnd()
    // row-25 is at the viewport top and lands 24px below it.
    navigate('row-25', true)
    step(2480)

    glide.end()
    // Down again, toward the live end 10px away. Measured from 2500, the last write, it is a move up.
    step(2490)

    expect(controller.isFollowing).toBe(true)
  })

  it('holds a row shown at once against what is left of the glide it interrupted', () => {
    const { viewport, controller, glide, navigate, step, layout } = atLiveEnd()
    navigate('row-24', true)
    step(2450)

    // A press on a far marker: the session ends the glide, then shows the row.
    glide.end()
    navigate('row-5', true)
    // The write stops the smooth scroll at the browser's next frame, which it still ran.
    step(viewport.scrollTop - 30)
    layout()

    expect(viewport.rowTop('row-5')).toBe(24)
    expect(controller.mode).toEqual({ kind: 'anchored', key: 'row-5', top: 24 })
  })

  it('reads a scroll as the reader’s again a moment after a row was shown at once', () => {
    vi.useFakeTimers({ now: 1_000 })
    const { viewport, controller, navigate, step } = atLiveEnd()
    navigate('row-5', true)

    vi.advanceTimersByTime(250)
    step(176)

    expect(viewport.scrollTop).toBe(176)
    expect(controller.mode).toEqual({ kind: 'anchored', key: 'row-1', top: -76 })
  })

  it('gives a row shown at once up to a reader who scrolls right after', () => {
    const { viewport, controller, glide, navigate, step } = atLiveEnd()
    navigate('row-5', true)

    // A wheel, a touch or a key: the session ends whatever the glide holds.
    glide.end()
    step(176)

    expect(viewport.scrollTop).toBe(176)
    expect(controller.mode).toEqual({ kind: 'anchored', key: 'row-1', top: -76 })
  })

  it('ends at the end of content that shrank short of where it was heading', () => {
    const { viewport, controller, navigate, step, scrollEnd } = atLiveEnd()
    navigate('row-22', false)
    // row-27 cannot reach the top: the glide heads for the end of the content, 324px down.
    navigate('row-27', true)
    step(2300)

    // The last row goes: the browser stops at the new end, 100px short.
    viewport.setRows(rows(29))
    step(viewport.maxScrollTop())
    scrollEnd()

    expect(controller.isFollowing).toBe(true)
  })

  it('is not ended, on its way down, by the end of an earlier scroll', () => {
    const { controller, glide, navigate, step, scrollEnd } = atLiveEnd()
    navigate('row-22', false)
    navigate('row-27', true)
    step(2300)

    // 200px short of the end of the content: the browser has not stopped.
    scrollEnd()

    expect(glide.track(controller)).toBe(true)
  })

  it('is over when the browser never reports its end', () => {
    vi.useFakeTimers({ now: 1_000 })
    const { controller, glide, navigate } = atLiveEnd()
    navigate('row-24', true)
    expect(glide.track(controller)).toBe(true)

    vi.advanceTimersByTime(2_000)

    expect(glide.track(controller)).toBe(false)
  })

  it('is over when its row leaves the transcript', () => {
    const { viewport, controller, glide, navigate } = atLiveEnd()
    navigate('row-24', true)

    viewport.setRows(rows(30).filter(([key]) => key !== 'row-24'))

    expect(glide.track(controller)).toBe(false)
  })
})
