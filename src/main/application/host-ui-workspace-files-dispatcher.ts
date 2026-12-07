import {
  HOST_UI_REVISION_34_WORKSPACE_FILES_CHANNELS,
  MACHINE_V1_WORKSPACE_FILES_CHANNELS,
} from '@shared/types/host-ui-machine-channels/workspace-files'
import type { HostMachineDispatchContext, HostUiDispatchContext } from './host-machine-connection'
import { areaChannelGuard, unroutedAreaChannel } from './host-ui-area-dispatch'

/** Workspace files and composer suggestions in the Session Host (ADR 0079, package D). */
export const isHostUiWorkspaceFilesChannel = areaChannelGuard(
  HOST_UI_REVISION_34_WORKSPACE_FILES_CHANNELS,
)
export const isWorkspaceFilesMachineChannel = areaChannelGuard(MACHINE_V1_WORKSPACE_FILES_CHANNELS)

export function dispatchHostUiWorkspaceFilesOperation(
  channel: (typeof HOST_UI_REVISION_34_WORKSPACE_FILES_CHANNELS)[number],
  _args: readonly unknown[],
  _context: HostUiDispatchContext,
) {
  return unroutedAreaChannel(channel)
}

export function dispatchWorkspaceFilesMachineOperation(
  channel: (typeof MACHINE_V1_WORKSPACE_FILES_CHANNELS)[number],
  _args: readonly unknown[],
  _context: HostMachineDispatchContext,
) {
  return unroutedAreaChannel(channel)
}
