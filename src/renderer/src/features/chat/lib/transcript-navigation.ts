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

/** How long a row put at its landing place is held there: what is left of a smooth scroll. */
const LANDING_HOLD_MS = 200

type GlideState =
  | {
      readonly kind: 'moving'
      readonly key: string
      readonly scroller: HTMLElement
      readonly deadline: number
      /** The scroll position the browser is heading for. */
      readonly destination: number
      /** The row's place in the content: its top plus the scroll position, which a scroll leaves alone. */
      readonly offset: number
    }
  | { readonly kind: 'landed'; readonly key: string; readonly deadline: number }

/**
 * A glide: the browser's own smooth scroll, taking a row to where the reader asked for it.
 *
 * The controller holds a row at an offset and writes the scroll position back when the two differ,
 * and a write stops a smooth scroll. It read a glide's first steps as something else: a step of a
 * pixel or less as the echo of its own last write, and one near the live end as the reader resting
 * there. Its next layout then wrote the old position back, and the press left the transcript where
 * it was (issue 591).
 *
 * So the scroll events and layouts of a glide are not the reader's. Each one holds the row where
 * the browser has it now, which leaves the controller nothing to write, and when the glide ends
 * the row is anchored where it landed, as a row shown at once is.
 *
 * The browser heads for a scroll position, not for the row. When content above the row changes
 * height (earlier rows mount as the view nears the top of the window), that position is no longer
 * the row's, so the row is put at its landing place at once.
 *
 * A row put at its landing place is held there for a moment, whether a glide gave up or the row
 * was shown at once. A write does not stop a smooth scroll before the browser's next frame, and
 * what the scroll moved until then arrives as one more scroll event: read as the reader's, it left
 * a row shown during a glide up to a frame's travel off, with another row anchored.
 */
export class TranscriptGlide {
  private current: GlideState | null = null

  start(
    controller: TranscriptViewportController,
    scroller: HTMLElement,
    row: { readonly key: string; readonly top: number; readonly distance: number },
  ) {
    this.current = {
      kind: 'moving',
      key: row.key,
      scroller,
      deadline: Date.now() + GLIDE_LIMIT_MS,
      destination: scroller.scrollTop + row.distance,
      offset: scroller.scrollTop + row.top,
    }
    this.track(controller)
    scroller.scrollBy({ top: row.distance, behavior: 'smooth' })
  }

  /** Puts a mounted row at its landing place at once, and holds it there for a moment. */
  land(controller: TranscriptViewportController, key: string) {
    this.current = { kind: 'landed', key, deadline: Date.now() + LANDING_HOLD_MS }
    this.track(controller)
  }

  /**
   * Holds the row: where it is now while the browser moves it, at its landing place once it was
   * put there. Returns whether a glide is under way: `false` leaves the scroll event or layout to
   * the controller. A glide whose row left the DOM, or whose time is up, is over.
   */
  track(controller: TranscriptViewportController) {
    const glide = this.current
    const top = glide && Date.now() <= glide.deadline ? controller.rowTop(glide.key) : null
    if (glide === null || top === null) {
      this.current = null
      return false
    }
    const shifted =
      glide.kind === 'moving' &&
      Math.abs(top + glide.scroller.scrollTop - glide.offset) > ARRIVED_PX
    if (shifted) {
      this.land(controller, glide.key)
      return true
    }
    // The controller's last write is not where the view is: the reader's next move starts here.
    controller.acceptScroll()
    controller.showRow({
      key: glide.key,
      top: glide.kind === 'landed' ? NEW_TURN_TOP_OFFSET_PX : top,
    })
    return true
  }

  /**
   * The browser reports the end of a scroll. Returns whether it was the glide's, which is then
   * over: the view is where the glide was heading, or at the end of content that shrank short of
   * it. The end of an earlier scroll, such as the write that followed the live end just before the
   * press, is reported a frame late and is not.
   */
  scrollEnded(controller: TranscriptViewportController) {
    const glide = this.current
    if (glide?.kind !== 'moving') return false
    const left = glide.destination - glide.scroller.scrollTop
    const stoppedShort = left > ARRIVED_PX && controller.distanceToBottom() <= ARRIVED_PX
    if (Math.abs(left) > ARRIVED_PX && !stoppedShort) return false
    const underWay = this.track(controller)
    this.current = null
    return underWay
  }

  /**
   * The reader did something else, and the view is theirs. Nothing is held one last time: the
   * browser applies a wheel's scroll before it reports the wheel, and holding the row would undo it.
   */
  end() {
    this.current = null
  }
}

/**
 * Takes the reader to a row, as the Codex desktop prompt rail does: smoothly when the row is within
 * one viewport of where it should be, at once when it is farther, and not at all when it is already
 * there, so a reader at the live end keeps following it. A row lands where a sent message does,
 * below the transcript's top fade.
 *
 * A smooth move is the browser's own, followed as a `glide`; an instant one is a write of the
 * controller's, held for a moment. Either anchors the row, so a reply streaming below does not
 * carry it away.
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
    glide.start(controller, scroller, { key, top, distance })
  } else {
    glide.land(controller, key)
  }
  return null
}
