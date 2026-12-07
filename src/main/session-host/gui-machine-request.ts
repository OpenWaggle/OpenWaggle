import { toHostUiJsonValue } from '@shared/host-ui-json'
import {
  MACHINE_CHANNEL_MAX_LENGTH,
  MACHINE_LANE_KEY_MAX_LENGTH,
  MAX_MACHINE_ARGUMENTS,
} from '@shared/schemas/local-session-machine'

/** The machine connection went away before the Host answered; the request may have run. */
export class GuiMachineConnectionLostError extends Error {
  constructor(channel: string) {
    super(`The Session Host connection closed before "${channel}" was answered.`)
    this.name = 'GuiMachineConnectionLostError'
  }
}

/** The window is not attached to a Session Host, or detached while the request waited. */
export class GuiMachineConnectionUnavailableError extends Error {
  constructor(channel: string) {
    super(`"${channel}" needs the Session Host, and this window is not connected to it.`)
    this.name = 'GuiMachineConnectionUnavailableError'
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

function encodeArgument(channel: string, argument: unknown) {
  if (argument === undefined) return { kind: 'undefined' as const }
  try {
    return { kind: 'value' as const, value: toHostUiJsonValue(argument) }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    throw new GuiMachineRequestInvalidError(channel, `has an argument JSON cannot carry: ${reason}`)
  }
}

/** The parts of a `machine` frame, checked against the bounds the Host's frame schema holds. */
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
  return { channel, laneKey, args: args.map((argument) => encodeArgument(channel, argument)) }
}
