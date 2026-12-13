/** How far a scroll event can land from where the controller put the view and still be its echo. */
export const SCROLL_ECHO_TOLERANCE_PX = 1

/**
 * The scroll events the transcript viewport caused itself, which are not the reader moving
 * (ADR 0036): the echo of the controller's own write, and while following, the browser clamping
 * the scroll to an end that moved again before the event.
 *
 * The clamp comes from a viewport that grows for one commit and shrinks in the next, as a docked
 * card folds and another opens. A layout read between them clamps the scroll to that moment's end,
 * and the event arrives once the end has moved, as if the reader had scrolled up. It comes with the
 * viewport's height changed since the last layout, or with a viewport of no height, which shows
 * nothing to scroll to. Reader intent (a wheel, a touch, a key, the scrollbar) leaves following
 * before its scroll, so it is never taken for a clamp. Nor is the scroll to a control focused in
 * the transcript, which can come with a resize: a transcript that gave its height to an opened
 * card takes its minimum back as keyboard focus moves into it (`globals.css`).
 */
export class ScrollEchoes {
  private expected: number | null = null
  private laidOutHeight: number | null = null
  private focusMoved = false
  private readonly clientHeight: () => number

  constructor(clientHeight: () => number) {
    this.clientHeight = clientHeight
  }

  /** The controller put the view at `scrollTop`. */
  wrote(scrollTop: number) {
    this.expected = scrollTop
  }

  /** The view moved by a scroll that is neither the reader's nor a write: a glide's step. */
  forget() {
    this.expected = null
  }

  /** The controller laid the view out at the viewport's current height. */
  laidOut() {
    this.laidOutHeight = this.clientHeight()
    this.focusMoved = false
  }

  /** Focus moved into the transcript: until the next layout, the browser may scroll to show it. */
  focused() {
    this.focusMoved = true
  }

  /** Whether a scroll event at `scrollTop` echoes the last write. A scroll elsewhere forgets it. */
  isEcho(scrollTop: number) {
    if (this.expected !== null && Math.abs(scrollTop - this.expected) <= SCROLL_ECHO_TOLERANCE_PX) {
      return true
    }
    this.expected = null
    return false
  }

  /** Whether a scroll event while following is the browser's clamp rather than the reader. */
  isClamp() {
    if (this.focusMoved) return false
    const height = this.clientHeight()
    return height === 0 || (this.laidOutHeight !== null && height !== this.laidOutHeight)
  }
}
