import {
  HOST_UI_REVISION_34_GIT_CHANNELS,
  MACHINE_V1_GIT_CHANNELS,
} from '@shared/types/host-ui-machine-channels/git'
import type { HostMachineDispatchContext, HostUiDispatchContext } from './host-machine-connection'
import { areaChannelGuard, unroutedAreaChannel } from './host-ui-area-dispatch'

/** Git and source control in the Session Host (ADR 0079, package C). */
export const isHostUiGitChannel = areaChannelGuard(HOST_UI_REVISION_34_GIT_CHANNELS)
export const isGitMachineChannel = areaChannelGuard(MACHINE_V1_GIT_CHANNELS)

export function dispatchHostUiGitOperation(
  channel: (typeof HOST_UI_REVISION_34_GIT_CHANNELS)[number],
  _args: readonly unknown[],
  _context: HostUiDispatchContext,
) {
  return unroutedAreaChannel(channel)
}

export function dispatchGitMachineOperation(
  channel: (typeof MACHINE_V1_GIT_CHANNELS)[number],
  _args: readonly unknown[],
  _context: HostMachineDispatchContext,
) {
  return unroutedAreaChannel(channel)
}
