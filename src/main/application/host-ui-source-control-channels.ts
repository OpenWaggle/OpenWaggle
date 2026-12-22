import type { HostBackedGuiChannel } from '@shared/types/host-ui-protocol'
import {
  dispatchHostUiLinkedChangeRequestOperation,
  isHostUiLinkedChangeRequestChannel,
} from './host-ui-linked-change-request-dispatcher'
import {
  dispatchHostUiSourceControlOperation as dispatchSessionSourceControlOperation,
  type HostUiSourceControlChannel as SessionSourceControlChannel,
  isHostUiSourceControlChannel as isSessionSourceControlChannel,
} from './host-ui-source-control-operation'
import type { HostUiLinkedChangeRequestChannel } from '@shared/types/host-ui-revision-40'

/** Session-coupled source control (revision 23, ADR 0048) and Linked change requests (revision 40). */
type HostUiSourceControlChannel = SessionSourceControlChannel | HostUiLinkedChangeRequestChannel

export function isHostUiSourceControlChannel(
  channel: HostBackedGuiChannel,
): channel is HostUiSourceControlChannel {
  return isSessionSourceControlChannel(channel) || isHostUiLinkedChangeRequestChannel(channel)
}

export function dispatchHostUiSourceControlOperation(
  channel: HostUiSourceControlChannel,
  args: readonly unknown[],
  negotiatedRevision?: number,
) {
  return isHostUiLinkedChangeRequestChannel(channel)
    ? dispatchHostUiLinkedChangeRequestOperation(channel, args)
    : dispatchSessionSourceControlOperation(channel, args, negotiatedRevision)
}
