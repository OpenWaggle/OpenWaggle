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
import {
  dispatchHostUiLinkedIssueOperation,
  type HostUiIssueChannel,
  isHostUiLinkedIssueChannel,
} from './host-ui-linked-issue-dispatcher'
import type {
  HostUiChangeRequestPageChannel,
  HostUiLinkedChangeRequestChannel,
} from '@shared/types/host-ui-revision-41'
import type { HostUiRepositoryCloneChannel } from '@shared/types/host-ui-revision-43'
import type { HostUiRepositoryPublishChannel } from '@shared/types/host-ui-revision-46'

/**
 * Session-coupled source control (revision 23, ADR 0048), Linked change requests (revision 40),
 * the Pull requests page (revision 41), linked issues & Issues page (revision 42), repository
 * cloning (revision 43), and "Work on this" for an issue (revision 48).
 */
type HostUiSourceControlChannel =
  | SessionSourceControlChannel
  | HostUiLinkedChangeRequestChannel
  | HostUiChangeRequestPageChannel
  | HostUiIssueChannel
  | HostUiRepositoryCloneChannel
  | HostUiRepositoryPublishChannel

export function isHostUiSourceControlChannel(
  channel: HostBackedGuiChannel,
): channel is HostUiSourceControlChannel {
  return (
    isSessionSourceControlChannel(channel) ||
    isHostUiLinkedChangeRequestChannel(channel) ||
    isHostUiChangeRequestPageChannel(channel) ||
    isHostUiLinkedIssueChannel(channel)
  )
}

export function dispatchHostUiSourceControlOperation(
  channel: HostUiSourceControlChannel,
  args: readonly unknown[],
  negotiatedRevision?: number,
) {
  if (isHostUiLinkedIssueChannel(channel)) {
    return dispatchHostUiLinkedIssueOperation(channel, args)
  }
  if (isHostUiLinkedChangeRequestChannel(channel)) {
    return dispatchHostUiLinkedChangeRequestOperation(channel, args)
  }
  if (isHostUiChangeRequestPageChannel(channel)) {
    return dispatchHostUiChangeRequestPageOperation(channel, args)
  }
  return dispatchSessionSourceControlOperation(channel, args, negotiatedRevision)
}
