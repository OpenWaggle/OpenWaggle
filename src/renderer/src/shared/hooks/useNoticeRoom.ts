import { type RefObject, useLayoutEffect, useState } from 'react'
import { measureNoticeRoom, type NoticeRoom, transcriptBeside } from '../lib/dock-room'
import { useChatSurfaceSize } from './useChatSurfaceSize'

/**
 * The room a shown notice keeps in a short chat's transcript while a card is open in `dock`
 * (`noticeRoom`). It is measured again as the dock, its cards or the transcript change size, and as
 * a notice comes or goes.
 */
export function useNoticeRoom(dock: RefObject<HTMLElement | null>) {
  const { short } = useChatSurfaceSize()
  const [room, setRoom] = useState<NoticeRoom>('full')
  useLayoutEffect(() => {
    const element = dock.current
    const transcript = element ? transcriptBeside(element) : null
    if (!short || !element || !transcript) return
    const measure = () => setRoom(measureNoticeRoom(element, transcript))
    measure()
    const resized = new ResizeObserver(measure)
    resized.observe(element)
    resized.observe(transcript)
    for (const child of element.children) resized.observe(child)
    // The notice stack mounts in the transcript with the first notice and leaves with the last.
    const notices = new MutationObserver(measure)
    notices.observe(transcript, { childList: true })
    return () => {
      resized.disconnect()
      notices.disconnect()
    }
  }, [dock, short])
  return short ? room : 'full'
}
