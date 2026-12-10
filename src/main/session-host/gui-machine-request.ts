import { randomUUID } from 'node:crypto'
import { toHostUiJsonValue } from '@shared/host-ui-json'
import {
  MACHINE_CHANNEL_MAX_LENGTH,
  MACHINE_LANE_KEY_MAX_LENGTH,
  MAX_MACHINE_ARGUMENTS,
} from '@shared/schemas/local-session-machine'
import { MAX_LOCAL_SESSION_LOGICAL_MESSAGE_BYTES } from './local-session-framing'
import { SerializedLocalSessionFrame } from './local-session-serialized-frame'
import { SessionHostUnreachableError } from './session-host-unreachable-error'

/**
 * How a caller stops waiting for a machine request. Stopping does not stop the Host: an area
 * that must stop work it started declares a cancel channel on another lane (ADR 0079).
 */
export interface GuiMachineRequestOptions {
  // An explicit undefined is allowed: `machineHandle` passes what an area may not configure.
  readonly signal?: AbortSignal | undefined
  /** Milliseconds after which the caller stops waiting; an explicit undefined waits on. */
  readonly timeoutMs?: number | undefined
}

/** The machine connection went away before the Host answered; the request may have run. */
export class GuiMachineConnectionLostError extends SessionHostUnreachableError {
  override readonly name = 'GuiMachineConnectionLostError'
  constructor(channel: string) {
    super(`The Session Host connection closed before "${channel}" was answered.`)
  }
}

/** The window is not attached to a Session Host, or detached while the request waited. */
export class GuiMachineConnectionUnavailableError extends SessionHostUnreachableError {
  override readonly name = 'GuiMachineConnectionUnavailableError'
  constructor(channel: string) {
    super(`"${channel}" needs the Session Host, and this window is not connected to it.`)
  }
}

/**
 * A request the Host would refuse as a malformed frame, closing the connection for every other
 * request too. It fails alone, before it is sent.
 */
export class GuiMachineRequestInvalidError extends Error {
  constructor(channel: string, reason: string) {
    super(`The machine request "${channel.slice(0, MACHINE_CHANNEL_MAX_LENGTH)}" ${reason}.`)
    this.name = 'GuiMachineRequestInvalidError'
  }
}

/**
 * The caller stopped waiting. When `sent` is false the Host never got the request; when true it
 * may still run it. A wait that timed out is a Host that did not answer in time, so asking again
 * later can succeed.
 */
export class GuiMachineRequestAbortedError extends SessionHostUnreachableError {
  override readonly name = 'GuiMachineRequestAbortedError'
  readonly sent: boolean

  constructor(channel: string, sent: boolean, reason: unknown) {
    const why = reason instanceof Error ? reason.message : 'the caller stopped waiting'
    super(
      sent
        ? `"${channel}" was sent, and the Session Host may still run it: ${why}`
        : `"${channel}" was not sent: ${why}`,
    )
    this.sent = sent
  }
}

/** The signal that ends a request's wait, from the caller's signal and timeout. */
export function guiMachineRequestSignal(options: GuiMachineRequestOptions) {
  const signals = [
    ...(options.signal ? [options.signal] : []),
    ...(options.timeoutMs === undefined ? [] : [AbortSignal.timeout(options.timeoutMs)]),
  ]
  if (signals.length === 0) return undefined
  return signals.length === 1 ? signals[0] : AbortSignal.any(signals)
}

function encodeArgument(channel: string, argument: unknown) {
  if (argument === undefined) return { kind: 'undefined' as const }
  try {
    return { kind: 'value' as const, value: toHostUiJsonValue(argument) }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    throw new GuiMachineRequestInvalidError(channel, `has an argument JSON cannot carry: ${reason}`)
  }
}

/**
 * A `machine` frame, serialized once, checked against the bounds the Host's frame schema and
 * framing hold. `bytes` is never less than what the Host counts against its bounds.
 */
export function encodeGuiMachineRequest(
  channel: string,
  laneKey: string,
  args: readonly unknown[],
) {
  if (channel.length === 0 || channel.length > MACHINE_CHANNEL_MAX_LENGTH) {
    throw new GuiMachineRequestInvalidError(channel, 'has a channel name of the wrong length')
  }
  if (laneKey.length === 0 || laneKey.length > MACHINE_LANE_KEY_MAX_LENGTH) {
    throw new GuiMachineRequestInvalidError(channel, 'has a lane key of the wrong length')
  }
  if (args.length > MAX_MACHINE_ARGUMENTS) {
    throw new GuiMachineRequestInvalidError(channel, 'has too many arguments')
  }
  const requestId = randomUUID()
  const json = JSON.stringify({
    kind: 'machine',
    requestId,
    channel,
    laneKey,
    args: args.map((argument) => encodeArgument(channel, argument)),
  })
  if (Buffer.byteLength(json) > MAX_LOCAL_SESSION_LOGICAL_MESSAGE_BYTES) {
    throw new GuiMachineRequestInvalidError(channel, 'is larger than one frame may be')
  }
  return {
    requestId,
    channel,
    laneKey,
    frame: new SerializedLocalSessionFrame('machine', json),
    bytes: json.length,
  }
}
