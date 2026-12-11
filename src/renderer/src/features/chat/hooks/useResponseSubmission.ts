import type {
  AgentLoopInteraction,
  AgentLoopInteractionResponse,
} from '@shared/types/agent-loop-interaction'
import { useState } from 'react'
import { restoreFocusBeforeRequest } from '../lib/pending-request-focus'

export type SubmitInteractionResponse = (
  interaction: AgentLoopInteraction,
  response: AgentLoopInteractionResponse,
) => Promise<void>

/**
 * Tracks the in-flight response for one request.
 *
 * `busy` stays latched after a success rather than clearing, because the interaction is about to
 * disappear from the pending list and re-enabling the buttons in that window invited a second
 * submission of a decision that had already been made.
 */
export function useResponseSubmission(
  interaction: AgentLoopInteraction,
  onRespond: SubmitInteractionResponse,
) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  function submit(response: AgentLoopInteractionResponse) {
    setError(null)
    setBusy(true)
    onRespond(interaction, response)
      .then(() => {
        // Every control here is `disabled={busy}`, and disabling the focused element blurs it, so
        // answering by keyboard moved focus to `<body>`: Escape stopped working and the next Tab
        // restarted from the top of the document, mid-sentence. Hand the caret back instead.
        restoreFocusBeforeRequest()
      })
      .catch((cause: unknown) => {
        setError(cause instanceof Error ? cause.message : String(cause))
        setBusy(false)
      })
  }

  return { busy, error, submit }
}
