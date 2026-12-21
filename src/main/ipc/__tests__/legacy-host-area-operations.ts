/**
 * The Host-backed channels whose area got its own Session Host dispatcher, so the legacy table in
 * `legacy-host-operations.ts` has no entry for them: each runs the Host's own operation.
 */

import type { HostBackedGuiChannel } from '@shared/types/host-ui-protocol'
import {
  dispatchHostUiConfigOperation,
  isHostUiConfigChannel,
} from '../../application/host-ui-config-dispatcher'
import {
  dispatchHostUiExtensionInstallOperation,
  isHostUiExtensionInstallChannel,
} from '../../application/host-ui-extension-install-operations'
import {
  dispatchHostUiGitOperation,
  isHostUiGitChannel,
} from '../../application/host-ui-git-dispatcher'
import {
  dispatchHostBackedSessionGuiOperation,
  isHostBackedSessionGuiChannel,
} from '../../application/host-ui-session-operation-dispatcher'
import {
  dispatchHostUiWorktreesOperation,
  isHostUiWorktreesChannel,
} from '../../application/host-ui-worktrees-dispatcher'
import type { LegacyHostOperation } from './legacy-host-operation-types'

/** The Host's own operation for a channel the legacy table leaves out, if its area has one. */
export function laterAreaHostOperation<C extends HostBackedGuiChannel>(channel: C) {
  if (isHostBackedSessionGuiChannel(channel)) {
    // Every other `sessions:*` channel ran the Host's own Session operation.
    return ((_event, ...args) =>
      dispatchHostBackedSessionGuiOperation(channel, args)) satisfies LegacyHostOperation<C>
  }
  if (isHostUiWorktreesChannel(channel)) {
    // Settings > Worktrees came after A-F5; its channels run the Host's own operation.
    return ((_event, ...args) =>
      dispatchHostUiWorktreesOperation(channel, args)) satisfies LegacyHostOperation<C>
  }
  if (isHostUiGitChannel(channel)) {
    // Git moved into the Session Host in revision 35 (ADR 0079); it runs the Host's own operation.
    return ((_event, ...args) =>
      dispatchHostUiGitOperation(channel, args, {
        negotiatedRevision: undefined,
      })) satisfies LegacyHostOperation<C>
  }
  if (isHostUiConfigChannel(channel)) {
    // Pi and project config moved to the Host in revision 35 (ADR 0079, package G); each channel
    // runs the Host's own operation. Another area's channel still needs an entry in the table.
    return ((_event, ...args) =>
      dispatchHostUiConfigOperation(channel, args, {
        negotiatedRevision: undefined,
      })) satisfies LegacyHostOperation<C>
  }
  if (isHostUiExtensionInstallChannel(channel)) {
    // Extension installs came after A-F5 (revision 39); they run the Host's own operation.
    return ((_event, ...args) =>
      dispatchHostUiExtensionInstallOperation(channel, args)) satisfies LegacyHostOperation<C>
  }
  return undefined
}
