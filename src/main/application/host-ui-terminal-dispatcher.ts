import {
  HOST_UI_REVISION_34_TERMINAL_CHANNELS,
  MACHINE_V1_TERMINAL_CHANNELS,
} from '@shared/types/host-ui-machine-channels/terminal'
import type { HostMachineDispatchContext, HostUiDispatchContext } from './host-machine-connection'
import { areaChannelGuard, unroutedAreaChannel } from './host-ui-area-dispatch'

/** Terminals in the Session Host (ADR 0079, package B). */
export const isHostUiTerminalChannel = areaChannelGuard(HOST_UI_REVISION_34_TERMINAL_CHANNELS)
export const isTerminalMachineChannel = areaChannelGuard(MACHINE_V1_TERMINAL_CHANNELS)

export function dispatchHostUiTerminalOperation(
  channel: (typeof HOST_UI_REVISION_34_TERMINAL_CHANNELS)[number],
  _args: readonly unknown[],
  _context: HostUiDispatchContext,
) {
  return unroutedAreaChannel(channel)
}

export function dispatchTerminalMachineOperation(
  channel: (typeof MACHINE_V1_TERMINAL_CHANNELS)[number],
  _args: readonly unknown[],
  _context: HostMachineDispatchContext,
) {
  return unroutedAreaChannel(channel)
}
