/**
 * What the Session Host says while it stops: after a drain begins it refuses new work, and a
 * window that waits until it is back gets an answer. `session-host-liveness.ts` and
 * `session-host-run-admission.ts` refuse with it.
 */
export const SESSION_HOST_STOPPING_MESSAGE =
  'The Session Host is stopping and is no longer accepting new work; try again once it has stopped.'

/**
 * What a send says when the window could not reach the Session Host within its wait and so sent
 * nothing. The chat's error card shows it as written (`session-host-not-reached`).
 */
export const SESSION_HOST_SEND_NOT_SENT_MESSAGE =
  'The Session Host could not be reached, so your message was not sent.'

/**
 * What a send says when the Session Host took the connection and never answered, as a frozen Host
 * does: the message may have arrived. The chat's error card shows it as written
 * (`session-host-unanswered`).
 */
export const SESSION_HOST_SEND_UNANSWERED_MESSAGE =
  'The Session Host did not answer, so your message may not have been sent.'

/**
 * The names of the errors a window's main process raises when it cannot reach the Session Host
 * yet: not running, not answering, a handover to a newer version, or its connection or client
 * closed or replaced during the call. Each heals by waiting. A renderer sees them only as text,
 * in front of the message Electron passes on ("Error invoking remote method '<channel>': <name>:
 * <message>"). Each class extends the main process's `SessionHostUnreachableError`, and
 * `session-host-unreachable-names.unit.test.ts` keeps this list equal to the classes that do.
 */
export const SESSION_HOST_UNREACHABLE_ERROR_NAMES = [
  'LocalSessionHostUnavailableError',
  'LocalSessionClientTimeoutError',
  'LocalSessionHostSocketError',
  'LocalSessionHostConnectionClosedError',
  'LocalSessionHostUpgradePendingError',
  'GuiMachineConnectionLostError',
  'GuiMachineConnectionUnavailableError',
  'GuiMachineRequestAbortedError',
  'GuiSessionHostNotAttachedError',
  'GuiSessionCommandNotAttachedError',
  'GuiSessionHostClientChangedError',
  'GuiSessionMessageNotSentError',
  'GuiSessionMessageUnansweredError',
] as const

export type SessionHostUnreachableErrorName = (typeof SESSION_HOST_UNREACHABLE_ERROR_NAMES)[number]

const ELECTRON_INVOKE_ERROR_NAME = /^Error invoking remote method '[^']+': ([A-Za-z]+): /u

/** The name of the main-process error a renderer call failed with, which Electron passes as text. */
export function electronInvokeErrorName(message: string) {
  return ELECTRON_INVOKE_ERROR_NAME.exec(message)?.[1]
}

/**
 * Whether a failed call can succeed by trying again later: the Host was stopping, or the window
 * could not reach it. Any other refusal (a Session without a Workspace, a wrong project) answers
 * the same until something changes, so no timer reads it again: a Host resync does, and so does
 * the window becoming visible again for a query that asks for it (`refetchFailedReadOnFocus` in
 * the renderer, or Project Actions' `refetchOnWindowFocus: true`).
 */
export function sessionHostFailureHealsByWaiting(message: string) {
  if (message.includes(SESSION_HOST_STOPPING_MESSAGE)) return true
  const name = electronInvokeErrorName(message)
  return SESSION_HOST_UNREACHABLE_ERROR_NAMES.some((candidate) => candidate === name)
}
