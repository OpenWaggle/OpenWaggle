import { useLayoutEffect, useRef, useState } from 'react'
import { roomToPinQuestion, transcriptBeside } from '../lib/dock-room'
import { revealInDock } from '../lib/docked-card-reveal'
import { useChatSurfaceSize } from './useChatSurfaceSize'
import { DOCKED_CARD_TITLE_ATTRIBUTE } from './useDockedCardFold'

/**
 * Whether an opened request pins its question with its heading (`roomToPinQuestion`), and the ref
 * for the question. Only a short chat measures: elsewhere the dock has room, and it pins. It is
 * measured again as the dock, the card or the transcript change size.
 *
 * Moving between the heading and the body mounts the question again, and opening the card puts
 * focus on it just before the first measure can move it. The ref takes focus along, and shows the
 * question in the dock as opening did (`focusOpenedCard`): moved to the body, it was above the
 * dock's top. React runs the old node's cleanup while that node is still in the page, then
 * attaches the new one.
 */
export function useRoomToPinQuestion(active: boolean) {
  const { short } = useChatSurfaceSize()
  const [room, setRoom] = useState(true)
  const question = useRef<HTMLElement | null>(null)
  /** The question had focus as it left the page: the one that replaces it takes it. */
  const refocus = useRef(false)
  useLayoutEffect(() => {
    const card = question.current?.closest<HTMLElement>('[data-request-ribbon]')
    const dock = card?.closest<HTMLElement>('[data-chat-dock]')
    const transcript = dock ? transcriptBeside(dock) : null
    if (!active || !short || !card || !dock || !transcript) return
    const measure = () => {
      const asked = card.querySelector<HTMLElement>(`[${DOCKED_CARD_TITLE_ATTRIBUTE}]`)
      if (asked) setRoom(roomToPinQuestion(dock, transcript, asked))
    }
    measure()
    const resized = new ResizeObserver(measure)
    for (const element of [dock, transcript, card, ...dock.children]) resized.observe(element)
    return () => resized.disconnect()
  }, [active, short])
  const questionRef = (node: HTMLElement | null) => {
    question.current = node
    if (!node) return
    if (refocus.current) {
      refocus.current = false
      node.focus({ preventScroll: true })
      const card = node.closest<HTMLElement>('[data-request-ribbon]')
      if (card) revealInDock(card, node, card)
    }
    return () => {
      refocus.current = document.activeElement === node
    }
  }
  return { pin: !active || !short || room, questionRef }
}
