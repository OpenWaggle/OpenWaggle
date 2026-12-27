/** How a Waggle Run's turns fail: with a final error, or by never starting. */
import {
  type AssistantMessage,
  isContextOverflow,
  isRetryableAssistantError,
} from '@earendil-works/pi-ai'
import type { AgentSession } from '@earendil-works/pi-coding-agent'
import { hasProviderWaitSentence } from '../provider-rate-limit/rate-limit-headers'

/**
 * Whether a Waggle turn's final error can recover on a later turn, by Pi's own rules. A transient
 * provider or network error (Pi already retried it) can; a rejected or expired sign-in, a missing
 * model, exhausted quota or billing, and a context overflow Pi could not compact away would fail
 * every turn, so they stop the collaboration. So does any error whose provider asked for a wait over
 * the cap (#735), a usage limit or credits among them, though Pi's rules may still read its words as
 * retryable.
 */
export function isRecoverableWaggleTurnError(message: AssistantMessage) {
  return (
    !isContextOverflow(message) &&
    isRetryableAssistantError(message) &&
    !hasProviderWaitSentence(message.errorMessage ?? '')
  )
}

/** Extension calls that start a turn and only report their failure to Pi's error listeners. */
const TURN_START_EVENTS = new Set(['send_message', 'send_user_message'])

/**
 * Calls `fail` when an extension reports that a turn it asked for could not start. A Waggle Run
 * waits for the turns its loop starts with `pi.sendMessage(..., { triggerTurn: true })`, which does
 * not wait for them, so nothing else would end it. A classic Run does not need this: Pi finishes
 * its turn, as with `pi.sendUserMessage()` sent while it streams. Returns the unsubscribe.
 */
export function onExtensionTurnStartFailure(
  session: Pick<AgentSession, 'extensionRunner'>,
  fail: (error: Error) => void,
) {
  return session.extensionRunner.onError((error) => {
    if (TURN_START_EVENTS.has(error.event)) {
      fail(new Error(`An extension could not start the next turn: ${error.error}`))
    }
  })
}
