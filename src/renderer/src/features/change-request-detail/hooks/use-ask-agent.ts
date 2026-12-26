import type { SessionId } from '@shared/types/brand'
import { useState } from 'react'
import {
  appendContextAttachmentToComposer,
  type ContextAttachment,
  sessionDraftPlace,
} from '@/features/composer/lib'
import { useComposerStore } from '@/features/composer/state'

/** How long the Session's Composer has to show after the Session opens. */
const COMPOSER_WAIT_MS = 10_000

/** Resolves once the visible draft is one of `sessionId`'s, or rejects after the wait. */
function sessionDraftShown(sessionId: SessionId) {
  const shown = (key: string | null) =>
    key !== null && sessionDraftPlace(key, sessionId, '') !== null
  if (shown(useComposerStore.getState().activeDraftContextKey)) return Promise.resolve()
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      stop()
      reject(
        new Error('The Session opened, but its Composer did not. Add the comment there by hand.'),
      )
    }, COMPOSER_WAIT_MS)
    const stop = useComposerStore.subscribe((state) => {
      if (!shown(state.activeDraftContextKey)) return
      clearTimeout(timer)
      stop()
      resolve()
    })
  })
}

/**
 * Opens the Session and adds the attachment to its Composer as a chip, for the person to send
 * with a question: nothing is sent. A failure's sentence stays beside the button that asked.
 */
export function useAskAgent(open: (sessionId: SessionId) => void) {
  const [pending, setPending] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const ask = async (sessionId: SessionId, attachment: ContextAttachment) => {
    if (pending) return
    setPending(true)
    setFailure(null)
    try {
      open(sessionId)
      await sessionDraftShown(sessionId)
      await appendContextAttachmentToComposer(attachment)
    } catch (error) {
      setFailure(
        error instanceof Error ? error.message : 'Could not add the comment to the Session.',
      )
    } finally {
      setPending(false)
    }
  }
  return { ask, pending, failure }
}
