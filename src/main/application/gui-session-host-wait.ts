import {
  SESSION_HOST_SEND_NOT_SENT_MESSAGE,
  SESSION_HOST_SEND_UNANSWERED_MESSAGE,
} from '@shared/domain/session-host-unreachable'
import type { LocalSessionCommandPayload } from '@shared/types/local-session-protocol'
import {
  LocalSessionClientTimeoutError,
  namedLocalSessionHostFailure,
} from '../session-host/local-session-client-protocol-error'
import { SessionHostUnreachableError } from '../session-host/session-host-unreachable-error'

/**
 * How long a window's Session command or Host UI call waits for a Session Host it cannot reach to
 * start or come back. The launcher's own takeover wait is 15 minutes, which kept a send waiting
 * with no word that long (QA round 5 of #599); the renderer's event bridge keeps that wait, since
 * nobody waits on it and it retries anyway.
 */
export const GUI_HOST_TAKEOVER_TIMEOUT_MS = 30_000

/** A person's message that never left the window: no Session Host answered within the wait. */
export class GuiSessionMessageNotSentError extends SessionHostUnreachableError {
  override readonly name = 'GuiSessionMessageNotSentError'
  constructor(cause: unknown) {
    super(SESSION_HOST_SEND_NOT_SENT_MESSAGE, { cause })
  }
}

/**
 * A person's message the Session Host took the connection for and never answered, as a frozen
 * Host does: it may have arrived, so the window offers no Retry that could send it twice.
 */
export class GuiSessionMessageUnansweredError extends SessionHostUnreachableError {
  override readonly name = 'GuiSessionMessageUnansweredError'
  constructor(cause: unknown) {
    super(SESSION_HOST_SEND_UNANSWERED_MESSAGE, { cause })
  }
}

function isMessageSend(payload: LocalSessionCommandPayload) {
  return (
    payload.contract === 'session-control-v2' && payload.request.command.operation === 'message'
  )
}

/** Whether a failed call may have reached the Host: its socket failed after the connect. */
function mayHaveReachedHost(failure: unknown) {
  if (typeof failure !== 'object' || failure === null || !('syscall' in failure)) return false
  return failure.syscall === 'read' || failure.syscall === 'write'
}

/**
 * The failure a window's command ends with when no Host answered within the wait. `priorFailure`
 * is the transport failure of the attempt before the wait, if any. When that attempt may have
 * reached the Host, a command that could change something says so; a send that sent nothing says
 * the message was not sent; anything else ends with the wait's own failure.
 */
export function guiHostNotReachedFailure(input: {
  readonly waitFailure: unknown
  readonly payload: LocalSessionCommandPayload
  readonly mayChange: boolean
  readonly priorFailure?: unknown
}) {
  if (input.mayChange && mayHaveReachedHost(input.priorFailure)) {
    return namedLocalSessionHostFailure(input.priorFailure, true)
  }
  if (isMessageSend(input.payload)) return new GuiSessionMessageNotSentError(input.waitFailure)
  return input.waitFailure
}

/** The failure a window's send ends with when the Host it reached never answered; else `failure`. */
export function guiSendUnansweredFailure(failure: unknown, payload: LocalSessionCommandPayload) {
  return isMessageSend(payload) && failure instanceof LocalSessionClientTimeoutError
    ? new GuiSessionMessageUnansweredError(failure)
    : failure
}
