import {
  HOST_UI_REVISION_34_CONFIG_CHANNELS,
  MACHINE_V1_CONFIG_CHANNELS,
} from '@shared/types/host-ui-machine-channels/config'
import type { HostMachineDispatchContext, HostUiDispatchContext } from './host-machine-connection'
import { areaChannelGuard, unroutedAreaChannel } from './host-ui-area-dispatch'

/** Pi and project configuration in the Session Host (ADR 0079, package G). */
export const isHostUiConfigChannel = areaChannelGuard(HOST_UI_REVISION_34_CONFIG_CHANNELS)
export const isConfigMachineChannel = areaChannelGuard(MACHINE_V1_CONFIG_CHANNELS)

export function dispatchHostUiConfigOperation(
  channel: (typeof HOST_UI_REVISION_34_CONFIG_CHANNELS)[number],
  _args: readonly unknown[],
  _context: HostUiDispatchContext,
) {
  return unroutedAreaChannel(channel)
}

export function dispatchConfigMachineOperation(
  channel: (typeof MACHINE_V1_CONFIG_CHANNELS)[number],
  _args: readonly unknown[],
  _context: HostMachineDispatchContext,
) {
  return unroutedAreaChannel(channel)
}
