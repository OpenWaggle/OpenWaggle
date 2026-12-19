import {
  SESSION_HOST_SEND_NOT_SENT_MESSAGE,
  SESSION_HOST_SEND_UNANSWERED_MESSAGE,
} from '@shared/domain/session-host-unreachable'
import type { LocalSessionCommandPayload } from '@shared/types/local-session-protocol'
import type { executeLocalSessionCommand } from '../session-host/local-session-client'
import {
  LocalSessionClientTimeoutError,
  LocalSessionHostSocketError,
  namedLocalSessionHostFailure,
  unavailableSocketCode,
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
 * A person's message that went out to the Session Host with no answer after it: the Host stopped
 * answering, or the connection dropped. It may have arrived, so the window offers no Retry that
 * could send it twice.
 */
export class GuiSessionMessageUnansweredError extends SessionHostUnreachableError {
  override readonly name = 'GuiSessionMessageUnansweredError'
  constructor(cause: unknown) {
    super(SESSION_HOST_SEND_UNANSWERED_MESSAGE, { cause })
  }
}

/** Whether a command delivers a person's message: a send, a Waggle send, or a steer. */
function deliversMessage(payload: LocalSessionCommandPayload) {
  if (payload.contract === 'session-waggle-v1') return true
  if (payload.contract !== 'session-control-v2') return false
  const { operation } = payload.request.command
  return operation === 'message' || operation === 'promote'
}

/** Whether a failed call may have reached the Host: its socket failed after the connect. */
function mayHaveReachedHost(failure: unknown) {
  if (typeof failure !== 'object' || failure === null || !('syscall' in failure)) return false
  return failure.syscall === 'read' || failure.syscall === 'write'
}

/**
 * The failure a window's command ends with when no Host answered within the wait. `priorFailure`
 * is the transport failure of the attempt before the wait, if any. A command that delivers a
 * message says it was not sent, and `guiMessageDeliveryFailure` says otherwise when it went out.
 * When the attempt before the wait may have reached the Host, any other command that could change
 * something says so; anything else ends with the wait's own failure.
 */
export function guiHostNotReachedFailure(input: {
  readonly waitFailure: unknown
  readonly payload: LocalSessionCommandPayload
  readonly mayChange: boolean
  readonly priorFailure?: unknown
}) {
  if (deliversMessage(input.payload)) return new GuiSessionMessageNotSentError(input.waitFailure)
  if (input.mayChange && mayHaveReachedHost(input.priorFailure)) {
    return namedLocalSessionHostFailure(input.priorFailure, true)
  }
  return input.waitFailure
}

/** A failure of the transport to the Host, not an answer from it. */
function isTransportFailure(failure: unknown) {
  return failure instanceof SessionHostUnreachableError || unavailableSocketCode(failure) !== null
}

/** A connection the Host never answered, or one that dropped. */
function isLostConnection(failure: unknown) {
  return (
    failure instanceof LocalSessionClientTimeoutError ||
    failure instanceof LocalSessionHostSocketError ||
    unavailableSocketCode(failure) !== null
  )
}

/**
 * The failure a window's command that delivers a message ends with, from whether the message went
 * out to the Host in any attempt (`messageWent`). A transport failure after it went out may have
 * left it with the Host, which never said so. A lost connection before it means the Host never got
 * it, as when a frozen Host takes the connection and never answers it. Any other failure, and
 * every command that delivers no message, ends as it is.
 */
function guiMessageDeliveryFailure(
  failure: unknown,
  payload: LocalSessionCommandPayload,
  messageWent: boolean,
) {
  if (!deliversMessage(payload)) return failure
  if (messageWent) {
    return isTransportFailure(failure) ? new GuiSessionMessageUnansweredError(failure) : failure
  }
  return isLostConnection(failure) ? new GuiSessionMessageNotSentError(failure) : failure
}

/**
 * Runs a window's command through `attempts`, telling a command that delivers a message whether
 * it went out to the Host before the transport failed (`guiMessageDeliveryFailure`). A retry keeps
 * what an earlier attempt sent.
 */
export async function withMessageDeliveryFailure<T>(
  payload: LocalSessionCommandPayload,
  execute: typeof executeLocalSessionCommand,
  attempts: (execute: typeof executeLocalSessionCommand) => Promise<T>,
) {
  let messageWent = false
  const noteWrite = () => {
    messageWent = true
  }
  try {
    return await attempts((input) => execute({ ...input, onCommandWrite: noteWrite }))
  } catch (error) {
    throw guiMessageDeliveryFailure(error, payload, messageWent)
  }
}
