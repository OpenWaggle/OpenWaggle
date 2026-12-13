import { describe, expect, it } from 'vitest'
import { TranscriptViewportController } from '../transcript-viewport-controller'
import { fakeViewport, rows } from './transcript-viewport.fixtures'

/**
 * A scroll event while following that the browser caused, clamping the scroll to an end that moved
 * again before the event (ADR 0036, "A browser clamp is not a reader"), against the reader's own
 * scrolls, which still leave the live end.
 */
describe('TranscriptViewportController: a browser clamp is not a reader', () => {
  it('keeps following when the viewport grows for one commit and shrinks before the scroll event', () => {
    const viewport = fakeViewport(rows(10), 100)
    const controller = new TranscriptViewportController(viewport.geometry)
    controller.applyLayout()

    // A docked card folds in one commit and another opens in the next: the viewport grows, the
    // browser clamps the scroll to that end as the first commit's layout reads it, and the dock
    // grows back before the clamp's scroll event arrives.
    viewport.setClientHeight(220)
    controller.applyLayout()
    viewport.setClientHeight(100)
    controller.handleScroll()
    controller.applyLayout()

    // Found in a Session pop-out: the clamp read as the reader scrolling 120px up from the end.
    expect(controller.isFollowing).toBe(true)
    expect(viewport.scrollTop).toBe(viewport.maxScrollTop())
  })

  it('keeps following when the viewport grows and shrinks between two layouts', () => {
    const viewport = fakeViewport(rows(10), 100)
    const controller = new TranscriptViewportController(viewport.geometry)
    controller.applyLayout()

    // A question arriving opened folds the queue in a commit of its own, which the transcript does
    // not lay out: the clamp comes from another layout read, and the viewport ends shorter.
    viewport.setClientHeight(169)
    viewport.setClientHeight(40)
    controller.handleScroll()
    controller.applyLayout()

    expect(controller.isFollowing).toBe(true)
    expect(viewport.scrollTop).toBe(viewport.maxScrollTop())
  })

  it('keeps following through a clamp while the viewport has no height before and after it', () => {
    const viewport = fakeViewport(rows(10), 0)
    const controller = new TranscriptViewportController(viewport.geometry)
    controller.applyLayout()

    // At 125% in a 420 x 400 pop-out the dock takes the whole chat, and a question arriving there
    // leaves the dock short for one commit.
    viewport.setClientHeight(57)
    viewport.setClientHeight(0)
    controller.handleScroll()
    viewport.setClientHeight(100)
    controller.applyLayout()

    expect(controller.isFollowing).toBe(true)
    expect(viewport.scrollTop).toBe(viewport.maxScrollTop())
  })

  it('takes the scroll to a control focused in the transcript as the reader, though it resized', () => {
    const viewport = fakeViewport(rows(10), 0)
    const controller = new TranscriptViewportController(viewport.geometry)
    controller.applyLayout()

    // A transcript that gave its height to an opened card takes its minimum back as focus moves
    // into it, and the browser scrolls to the focused control in that same frame.
    controller.readerFocused()
    viewport.setClientHeight(72)
    viewport.userScrollTo(300)
    controller.handleScroll()
    controller.applyLayout()

    expect(controller.isFollowing).toBe(false)
    expect(viewport.scrollTop).toBe(300)
  })

  it('takes a clamp for one again once a layout follows a focus that scrolled nothing', () => {
    const viewport = fakeViewport(rows(10), 100)
    const controller = new TranscriptViewportController(viewport.geometry)
    controller.applyLayout()
    controller.readerFocused()
    controller.applyLayout()

    viewport.setClientHeight(220)
    viewport.setClientHeight(40)
    controller.handleScroll()
    controller.applyLayout()

    expect(controller.isFollowing).toBe(true)
    expect(viewport.scrollTop).toBe(viewport.maxScrollTop())
  })

  it('keeps the place of a reader who left the end and scrolls on as the composer grows', () => {
    const viewport = fakeViewport(rows(10), 100)
    const controller = new TranscriptViewportController(viewport.geometry)
    controller.applyLayout()
    controller.leaveLiveEnd()
    viewport.userScrollTo(400)
    controller.handleScroll()

    // The composer grows by a line as the reader scrolls on, both before the next layout.
    viewport.setClientHeight(80)
    viewport.userScrollTo(200)
    controller.handleScroll()
    controller.applyLayout()

    expect(controller.isFollowing).toBe(false)
    expect(viewport.scrollTop).toBe(200)
  })

  it('leaves the live end for a scroll with no resize, as focus moving up into the transcript', () => {
    const viewport = fakeViewport(rows(10), 100)
    const controller = new TranscriptViewportController(viewport.geometry)
    controller.applyLayout()

    viewport.userScrollTo(400)
    controller.handleScroll()
    controller.applyLayout()

    expect(controller.isFollowing).toBe(false)
    expect(viewport.scrollTop).toBe(400)
  })
})
