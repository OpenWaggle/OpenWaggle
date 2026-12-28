import { useEffect, useLayoutEffect, useState } from 'react'
import {
  type PendingRestoreRequest,
  savedReadingPosition,
  TranscriptViewportSession,
} from '../lib/transcript-viewport-session'

/**
 * Connects one transcript viewport to React (ADR 0036).
 *
 * The session object is created once per mount; the component that uses this hook is keyed by
 * Session and branch, so each reading position gets its own instance.
 */
export function useTranscriptViewport(positionKey: string, hasRows: boolean) {
  const [showScrollToBottom, setShowScrollToBottom] = useState(false)
  const [showScrollbar, setShowScrollbar] = useState(false)
  const [boundsLikeFollower, setBoundsLikeFollower] = useState(true)
  const [pendingRestore, setPendingRestore] = useState<PendingRestoreRequest | null>(() => {
    const key = savedReadingPosition(positionKey)?.key
    return key ? { key, attempt: 0 } : null
  })
  const [session] = useState(
    () =>
      new TranscriptViewportSession(positionKey, {
        setShowScrollToBottom,
        setShowScrollbar,
        setPendingRestore: (next) =>
          setPendingRestore((prev) =>
            prev !== null && next !== null && prev.key === next.key && prev.attempt === next.attempt
              ? prev
              : next,
          ),
        setBoundsLikeFollower,
      }),
  )

  useLayoutEffect(() => {
    if (hasRows) session.armRestore()
  }, [hasRows, session])

  useLayoutEffect(() => {
    const { scroller, rows } = session
    if (!scroller || !rows || typeof ResizeObserver === 'undefined') return
    /*
     * The rows, not the content column: the layout writes the end space at the column's foot from
     * this callback. An observed box that changes in its own callback is reported again in the same
     * frame, and Chromium logs "ResizeObserver loop completed with undelivered notifications" while
     * every reply grows into the space a sent turn holds.
     */
    const observer = new ResizeObserver(() => session.resized())
    observer.observe(rows)
    observer.observe(scroller)
    return () => observer.disconnect()
  }, [session])

  useEffect(() => () => session.dispose(), [session])

  return { session, showScrollToBottom, showScrollbar, pendingRestore, boundsLikeFollower }
}
