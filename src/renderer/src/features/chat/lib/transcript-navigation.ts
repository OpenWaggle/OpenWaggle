import {
  NEW_TURN_TOP_OFFSET_PX,
  type TranscriptViewportController,
} from './transcript-viewport-controller'

/** How long a navigation may wait for its row: the Host may have to read older history first. */
export const NAVIGATION_GRACE_MS = 10_000
/** A move shorter than this is a row already where it was asked to be. */
const ARRIVED_PX = 1

/**
 * Takes the reader to a row, as the Codex desktop prompt rail does: smoothly when the row is within
 * one viewport of where it should be, at once when it is farther, and not at all when it is already
 * there, so a reader at the live end keeps following it. A row lands where a sent message does,
 * below the transcript's top fade.
 *
 * A smooth move is the browser's own, which the controller reads as the reader scrolling; an
 * instant one anchors the row, so a reply streaming below does not carry it away.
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
    controller.leaveLiveEnd()
    scroller.scrollBy({ top: distance, behavior: 'smooth' })
  } else {
    controller.showRow(position)
  }
  return null
}
