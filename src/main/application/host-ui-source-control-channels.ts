import type { HostBackedGuiChannel } from '@shared/types/host-ui-protocol'
import {
  dispatchHostUiLinkedChangeRequestOperation,
  isHostUiLinkedChangeRequestChannel,
} from './host-ui-linked-change-request-dispatcher'
import {
  dispatchHostUiChangeRequestPageOperation,
  isHostUiChangeRequestPageChannel,
} from './host-ui-change-request-page-channels'
import {
  dispatchHostUiSourceControlOperation as dispatchSessionSourceControlOperation,
  type HostUiSourceControlChannel as SessionSourceControlChannel,
  isHostUiSourceControlChannel as isSessionSourceControlChannel,
} from './host-ui-source-control-operation'
import type {
  HostUiChangeRequestPageChannel,
  HostUiLinkedChangeRequestChannel,
} from '@shared/types/host-ui-revision-41'

/**
 * Session-coupled source control (revision 23, ADR 0048), Linked change requests (revision 40)
 * and the Pull requests page (revision 41).
 */
type HostUiSourceControlChannel =
  | SessionSourceControlChannel
  | HostUiLinkedChangeRequestChannel
  | HostUiChangeRequestPageChannel

export function isHostUiSourceControlChannel(
  channel: HostBackedGuiChannel,
): channel is HostUiSourceControlChannel {
  return (
    isSessionSourceControlChannel(channel) ||
    isHostUiLinkedChangeRequestChannel(channel) ||
    isHostUiChangeRequestPageChannel(channel)
  )
}

export function dispatchHostUiSourceControlOperation(
  channel: HostUiSourceControlChannel,
  args: readonly unknown[],
  negotiatedRevision?: number,
) {
  if (isHostUiLinkedChangeRequestChannel(channel)) {
    return dispatchHostUiLinkedChangeRequestOperation(channel, args)
  }
  if (isHostUiChangeRequestPageChannel(channel)) {
    return dispatchHostUiChangeRequestPageOperation(channel, args)
  }
  return dispatchSessionSourceControlOperation(channel, args, negotiatedRevision)
}
