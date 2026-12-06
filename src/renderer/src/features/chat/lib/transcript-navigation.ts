import {
  NEW_TURN_TOP_OFFSET_PX,
  type TranscriptViewportController,
} from './transcript-viewport-controller'

/** How long a navigation may wait for its row: the Host may have to read older history first. */
export const NAVIGATION_GRACE_MS = 10_000
/** A move shorter than this is a row already where it was asked to be. */
const ARRIVED_PX = 1
/** How long a glide may last; a smooth scroll of one viewport ends well inside it. */
const GLIDE_LIMIT_MS = 1_500

/**
 * A glide: the browser's own smooth scroll, taking a row to where the reader asked for it.
 *
 * The controller holds a row at an offset and writes the scroll position back when the two differ,
 * and a write stops a smooth scroll where it is. It read a glide's first steps as something else:
 * a step of a pixel or less as the echo of its own last write, and one near the live end as the
 * reader resting there. Its next layout then wrote the old position back, and the press left the
 * transcript where it was (issue 591).
 *
 * So the scroll events and layouts of a glide are not the reader's. Each one holds the row where
 * the browser has it now, which leaves the controller nothing to write, and when the glide ends
 * the row is anchored where it landed, as a row shown at once is.
 */
export class TranscriptGlide {
  private key: string | null = null
  private deadline = 0

  start(
    controller: TranscriptViewportController,
    scroller: HTMLElement,
    key: string,
    distance: number,
  ) {
    this.key = key
    this.deadline = Date.now() + GLIDE_LIMIT_MS
    this.track(controller)
    scroller.scrollBy({ top: distance, behavior: 'smooth' })
  }

  /**
   * Holds the row where it is now. Returns whether a glide is under way: `false` leaves the scroll
   * event or layout to the controller. A glide whose row left the DOM, or which never reported its
   * end, is over.
   */
  track(controller: TranscriptViewportController) {
    const top =
      this.key !== null && Date.now() <= this.deadline ? controller.rowTop(this.key) : null
    if (this.key === null || top === null) {
      this.key = null
      return false
    }
    controller.showRow({ key: this.key, top })
    return true
  }

  /**
   * The glide is over, at its end or because the reader did something else: the row stays where
   * it is. Returns whether one was under way.
   */
  end(controller: TranscriptViewportController) {
    const underWay = this.track(controller)
    this.key = null
    return underWay
  }
}

/**
 * Takes the reader to a row, as the Codex desktop prompt rail does: smoothly when the row is within
 * one viewport of where it should be, at once when it is farther, and not at all when it is already
 * there, so a reader at the live end keeps following it. A row lands where a sent message does,
 * below the transcript's top fade.
 *
 * A smooth move is the browser's own, followed as a `glide`; an instant one is the controller's.
 * Either anchors the row, so a reply streaming below does not carry it away.
 *
 * Returns `null` once the row is shown. A row that is not mounted returns the navigation to wait
 * for: the window is rebuilt around it, after the Host's older history is read when it is older
 * than the loaded rows.
 */
export function navigateToRow(
  controller: TranscriptViewportController,
  scroller: HTMLElement | null,
  key: string,
  smooth: boolean,
  glide: TranscriptGlide,
) {
  const position = { key, top: NEW_TURN_TOP_OFFSET_PX }
  const top = controller.rowTop(key)
  if (top === null || !scroller) {
    return { position, deadline: Date.now() + NAVIGATION_GRACE_MS, navigated: true as const }
  }
  // As far as the content allows: the last prompt of a short turn cannot reach the top.
  const distance = Math.max(
    -scroller.scrollTop,
    Math.min(top - position.top, controller.distanceToBottom()),
  )
  if (Math.abs(distance) < ARRIVED_PX) return null
  if (smooth && Math.abs(distance) <= scroller.clientHeight) {
    glide.start(controller, scroller, key, distance)
  } else {
    controller.showRow(position)
  }
  return null
}
