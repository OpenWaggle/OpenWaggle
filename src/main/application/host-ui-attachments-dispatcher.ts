import {
  HOST_UI_REVISION_34_ATTACHMENTS_CHANNELS,
  MACHINE_V1_ATTACHMENTS_CHANNELS,
} from '@shared/types/host-ui-machine-channels/attachments'
import type { HostMachineDispatchContext, HostUiDispatchContext } from './host-machine-connection'
import { areaChannelGuard, unroutedAreaChannel } from './host-ui-area-dispatch'

/** Attachments and resource attach in the Session Host (ADR 0079, package F). */
export const isHostUiAttachmentsChannel = areaChannelGuard(HOST_UI_REVISION_34_ATTACHMENTS_CHANNELS)
export const isAttachmentsMachineChannel = areaChannelGuard(MACHINE_V1_ATTACHMENTS_CHANNELS)

export function dispatchHostUiAttachmentsOperation(
  channel: (typeof HOST_UI_REVISION_34_ATTACHMENTS_CHANNELS)[number],
  _args: readonly unknown[],
  _context: HostUiDispatchContext,
) {
  return unroutedAreaChannel(channel)
}

export function dispatchAttachmentsMachineOperation(
  channel: (typeof MACHINE_V1_ATTACHMENTS_CHANNELS)[number],
  _args: readonly unknown[],
  _context: HostMachineDispatchContext,
) {
  return unroutedAreaChannel(channel)
}
