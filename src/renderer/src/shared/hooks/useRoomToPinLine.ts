import { type RefObject, useLayoutEffect, useState } from 'react'
import { scrollParent } from '../lib/docked-card-reveal'
import { roomToPinLine, transcriptBeside } from '../lib/dock-room'

const LINE_BELOW_PROPERTY = '--docked-line-below'
const MAX_HEIGHT_PROPERTY = 'max-height'
/** An opened card's decisions, pinned over the line's: the card the line gives way to. */
const OPENED_DECISIONS = '[data-docked-actions="pinned"]'

/**
 * Whether `shell`, the queue folded to its line under an opened card, can stay pinned at the bottom
 * of the dock, on the composer, and leave the opened card a row of its body between its own pinned
 * rows (`roomToPinLine`, the same whether a notice shows or not). Where the dock is too short for
 * all of them, the line gives way: it scrolls with the dock, out of view below the opened card's
 * decisions, where the dock starts then. Pinned as well, a line lay under the opened card's
 * decisions at 110% in the smallest pop-out with touch, and a tap meant for its toggle reached
 * "Allow once". Left at the dock's end, the decisions sat on it, over the card's pinned heading.
 * While it gives way the dock grows no taller than its content less the line, so a notice leaving
 * neither brings the line into view nor lifts the card's decisions: they rose 48px at 110% in the
 * smallest pop-out. A card longer than the dock loses no room to it.
 *
 * `active` holds only while the line is mounted: measured while it was not, the line never pinned
 * once a first message was queued in a chat already short. While it pins, it sets the line's height
 * on the dock as `--docked-line-below`, where `globals.css` pins the opened card's decisions above
 * it: a constant was 6px too much at 85% with touch, and too little for a queue that also shows it
 * could not be read.
 */
export function useRoomToPinLine(shell: RefObject<HTMLElement | null>, active: boolean) {
  const [room, setRoom] = useState(false)
  useLayoutEffect(() => {
    const line = shell.current
    const dock = line ? scrollParent(line) : null
    if (!active || !line || !dock) return
    const transcript = transcriptBeside(dock)
    let gaveWay = false
    const measure = () => {
      const height = line.offsetHeight
      const fits = roomToPinLine(dock, transcript, line)
      // Set on the dock, not through state: the decisions it places are another card's.
      if (fits) dock.style.setProperty(LINE_BELOW_PROPERTY, `${String(height)}px`)
      else dock.style.removeProperty(LINE_BELOW_PROPERTY)
      setRoom(fits)
      const givesWay = !fits && dock.querySelector(OPENED_DECISIONS) !== null
      const most = `${String(dock.scrollHeight - height)}px`
      if (givesWay) dock.style.setProperty(MAX_HEIGHT_PROPERTY, most)
      else dock.style.removeProperty(MAX_HEIGHT_PROPERTY)
      // The dock is reversed, its end at 0: the line starts just out of view below the card.
      if (givesWay && !gaveWay && dock.scrollTop > -height) dock.scrollTop = -height
      gaveWay = givesWay
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(dock)
    observer.observe(line)
    for (const child of dock.children) observer.observe(child)
    // An opened request's question moves into its pinned heading where the room allows, which
    // changes the rows pinned over the line but no size the observer sees: the line stayed pinned
    // on a 320px phone page at 125% with touch and left the request no row of its body.
    const rows = new MutationObserver(measure)
    rows.observe(dock, { childList: true, subtree: true })
    return () => {
      observer.disconnect()
      rows.disconnect()
      dock.style.removeProperty(LINE_BELOW_PROPERTY)
      dock.style.removeProperty(MAX_HEIGHT_PROPERTY)
    }
  }, [shell, active])
  return active && room
}
