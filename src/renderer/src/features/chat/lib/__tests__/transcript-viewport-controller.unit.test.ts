import { describe, expect, it } from 'vitest'
import { TranscriptViewportController } from '../transcript-viewport-controller'
import { fakeViewport, rows } from './transcript-viewport.fixtures'

describe('TranscriptViewportController', () => {
  it('follows the live end as content grows', () => {
    const viewport = fakeViewport(rows(10))
    const controller = new TranscriptViewportController(viewport.geometry)
    controller.applyLayout()
    expect(viewport.scrollTop).toBe(500)

    viewport.setRows([...rows(10), ['row-10', 300]])
    controller.applyLayout()
    expect(viewport.scrollTop).toBe(800)
  })

  it('keeps following when the viewport shrinks, such as a growing composer', () => {
    const viewport = fakeViewport(rows(10))
    const controller = new TranscriptViewportController(viewport.geometry)
    controller.applyLayout()

    viewport.setClientHeight(344)
    controller.applyLayout()

    expect(viewport.scrollTop).toBe(viewport.maxScrollTop())
  })

  // A Session pop-out resized while a reply streams, its window grown and shrunk in steps, each
  // step with more of the reply.
  const RESIZE_STEPS = [440, 500, 600, 700, 900, 700, 600, 500, 440, 400]

  it('stays at the live end through a resize while a reply streams', () => {
    const viewport = fakeViewport(rows(10), 400)
    const controller = new TranscriptViewportController(viewport.geometry)
    controller.applyLayout()

    RESIZE_STEPS.forEach((height, step) => {
      viewport.setRows([...rows(10), ['reply', 100 + 30 * step]])
      viewport.setClientHeight(height)
      controller.applyLayout()
      expect(viewport.scrollTop).toBe(viewport.maxScrollTop())
    })
    expect(controller.isFollowing).toBe(true)
  })

  it('keeps a reader who scrolled up on their row through a resize while a reply streams', () => {
    const viewport = fakeViewport([...rows(10), ['reply', 100]], 400)
    const controller = new TranscriptViewportController(viewport.geometry)
    viewport.userScrollTo(300)
    controller.handleScroll()
    const before = viewport.rowTop('row-4')

    RESIZE_STEPS.forEach((height, step) => {
      viewport.setRows([...rows(10), ['reply', 130 + 30 * step]])
      viewport.setClientHeight(height)
      controller.applyLayout()
      expect(viewport.rowTop('row-4')).toBe(before)
    })
    expect(controller.isFollowing).toBe(false)
  })

  it('holds the reading position when earlier rows are inserted above it', () => {
    const viewport = fakeViewport(rows(10))
    const controller = new TranscriptViewportController(viewport.geometry)
    viewport.userScrollTo(0)
    controller.handleScroll()
    const before = viewport.rowTop('row-0')

    viewport.setRows([...rows(40, 100, 'older'), ...rows(10)])
    controller.applyLayout()

    // Load earlier used to leave scrollTop unchanged and move the reader's row 16,129px down.
    expect(viewport.rowTop('row-0')).toBe(before)
    expect(viewport.scrollTop).toBe(4000)
  })

  it('holds the reading position when a turn above folds away', () => {
    const viewport = fakeViewport([['u1', 100], ['work', 1000], ['a1', 100], ...rows(10)])
    const controller = new TranscriptViewportController(viewport.geometry)
    viewport.userScrollTo(1500)
    controller.handleScroll()
    const before = viewport.rowTop('row-3')

    viewport.setRows([['u1', 100], ['fold', 40], ['a1', 100], ...rows(10)])
    controller.applyLayout()

    expect(viewport.rowTop('row-3')).toBe(before)
  })

  it('rejoins the live end when the reader scrolls back near the bottom', () => {
    const viewport = fakeViewport(rows(10))
    const controller = new TranscriptViewportController(viewport.geometry)
    viewport.userScrollTo(100)
    controller.handleScroll()
    expect(controller.isFollowing).toBe(false)

    viewport.userScrollTo(480)
    controller.handleScroll()
    expect(controller.isFollowing).toBe(true)
  })

  it('does not pull a reader back to the end when they nudge upward near the bottom', () => {
    const viewport = fakeViewport(rows(10))
    const controller = new TranscriptViewportController(viewport.geometry)
    controller.applyLayout()
    viewport.userScrollTo(470)
    controller.handleScroll()

    viewport.setRows([...rows(10), ['row-10', 300]])
    controller.applyLayout()
    expect(controller.isFollowing).toBe(false)
    expect(viewport.scrollTop).toBe(470)
  })

  it('keeps following when shrinking content makes the browser clamp the scroll position', () => {
    const viewport = fakeViewport(rows(10))
    const controller = new TranscriptViewportController(viewport.geometry)
    controller.applyLayout()

    // A status row disappears: the browser clamps scrollTop down and fires a scroll event.
    viewport.setRows(rows(9))
    controller.handleScroll()
    viewport.setRows([...rows(9), ['row-9', 400]])
    controller.applyLayout()

    // Found in Electron QA: the clamp read as an upward scroll and the view stopped following.
    expect(controller.isFollowing).toBe(true)
    expect(viewport.scrollTop).toBe(viewport.maxScrollTop())
  })

  it('ignores the echo of its own scroll writes', () => {
    const viewport = fakeViewport(rows(10))
    const controller = new TranscriptViewportController(viewport.geometry)
    controller.applyLayout()
    controller.handleScroll()
    expect(controller.isFollowing).toBe(true)
  })

  it('leaves the live end at once on upward intent', () => {
    const viewport = fakeViewport(rows(10))
    const controller = new TranscriptViewportController(viewport.geometry)
    controller.applyLayout()
    controller.leaveLiveEnd()
    viewport.setRows([...rows(10), ['row-10', 300]])
    controller.applyLayout()
    expect(viewport.scrollTop).toBe(500)
  })

  it('keeps a toggled disclosure under the pointer instead of chasing the end', () => {
    const viewport = fakeViewport(rows(10))
    const controller = new TranscriptViewportController(viewport.geometry)
    controller.applyLayout()
    const foldTop = viewport.rowTop('row-8')

    controller.hold('row-8')
    viewport.setRows([...rows(9), ['row-9', 900]])
    controller.applyLayout()

    expect(viewport.rowTop('row-8')).toBe(foldTop)
    controller.releaseHold()
    expect(controller.isFollowing).toBe(false)
  })

  it('resumes following after a hold that ends at the live end', () => {
    const viewport = fakeViewport(rows(10))
    const controller = new TranscriptViewportController(viewport.geometry)
    controller.applyLayout()
    controller.hold('row-9')
    controller.releaseHold()
    expect(controller.isFollowing).toBe(true)
  })

  it('restores a saved reading position by row, not by pixel offset', () => {
    const viewport = fakeViewport([...rows(40, 100, 'older'), ...rows(10)])
    const controller = new TranscriptViewportController(viewport.geometry)
    controller.restore({ key: 'row-2', top: 30 })

    expect(viewport.rowTop('row-2')).toBe(30)
    expect(controller.readingPosition()).toEqual({ key: 'row-2', top: 30 })
  })

  it('treats a reading position at the very end as following, when saving and restoring', () => {
    const viewport = fakeViewport(rows(10))
    const controller = new TranscriptViewportController(viewport.geometry)
    controller.restore({ key: 'row-8', top: 18 })

    // Found in Electron QA: restored anchored at the end, a growing composer then hid 156px.
    expect(controller.isFollowing).toBe(true)
    expect(controller.readingPosition()).toBeNull()
  })

  it('keeps the newest content in view when an anchored reader rests exactly at the end', () => {
    const viewport = fakeViewport(rows(10))
    const controller = new TranscriptViewportController(viewport.geometry)
    // An anchor that lands at the end without a restore, as a lost anchor re-captured there does.
    controller.applyLayout()
    controller.hold('row-9')
    controller.releaseHold()
    viewport.setClientHeight(344)
    controller.applyLayout()

    expect(viewport.scrollTop).toBe(viewport.maxScrollTop())
  })

  it('does not treat the bottom of a window with newer unmounted rows as the live end', () => {
    const viewport = fakeViewport(rows(10))
    const controller = new TranscriptViewportController(viewport.geometry)
    controller.setWindowHasLater(true)
    viewport.userScrollTo(100)
    controller.handleScroll()

    // Review finding: reaching the bottom of a capped slice marked the reader following, and the
    // window jumped to the newest rows past all the history in between.
    viewport.userScrollTo(500)
    controller.handleScroll()
    controller.applyLayout()
    expect(controller.isFollowing).toBe(false)
    // Saved as a reading position, not "following": reopening must not skip the history between.
    expect(controller.readingPosition()).not.toBeNull()
    controller.restore({ key: 'row-8', top: 18 })
    expect(controller.isFollowing).toBe(false)
  })

  it('keeps the anchor when the final page of newer rows mounts at the window bottom', () => {
    const viewport = fakeViewport(rows(10))
    const controller = new TranscriptViewportController(viewport.geometry)
    controller.setWindowHasLater(true)
    viewport.userScrollTo(100)
    controller.handleScroll()
    viewport.userScrollTo(500)
    controller.handleScroll()
    const anchored = controller.readingPosition()

    viewport.setRows([...rows(10), ...rows(5, 100, 'later')])
    controller.setWindowHasLater(false)
    controller.applyLayout()

    // Review finding: a stale "resting at the end" turned this into following, skipping the page.
    expect(controller.isFollowing).toBe(false)
    expect(controller.readingPosition()).toEqual(anchored)
  })

  it('moves the anchor to the next visible row when its row leaves the DOM', () => {
    const viewport = fakeViewport(rows(10))
    const controller = new TranscriptViewportController(viewport.geometry)
    viewport.userScrollTo(250)
    controller.handleScroll()
    expect(controller.readingPosition()?.key).toBe('row-2')

    viewport.setRows(rows(10).filter(([key]) => key !== 'row-2'))
    controller.applyLayout()
    expect(controller.readingPosition()?.key).not.toBe('row-2')
  })
})
