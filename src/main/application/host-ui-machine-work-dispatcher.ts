import { toHostUiJsonValue } from '@shared/host-ui-json'
import type { HostUiWireValue } from '@shared/types/host-ui-protocol'
import {
  HOST_UI_REVISION_35_REQUIRED_CHANNELS,
  type HostUiRevision35Channel,
  isMachineGuiChannel,
  type MachineGuiChannel,
} from '@shared/types/host-ui-machine-channels/revision-35'
import type { LocalSessionCallerIdentity } from '@shared/types/local-session-profile'
import * as Effect from 'effect/Effect'
import type { HostMachineDispatchContext, HostUiDispatchContext } from './host-machine-connection'
import { areaChannelGuard, unroutedAreaChannel } from './host-ui-area-dispatch'
import {
  dispatchAttachmentsMachineOperation,
  dispatchHostUiAttachmentsOperation,
  isAttachmentsMachineChannel,
  isHostUiAttachmentsChannel,
} from './host-ui-attachments-dispatcher'
import {
  dispatchConfigMachineOperation,
  dispatchHostUiConfigOperation,
  isConfigMachineChannel,
  isHostUiConfigChannel,
} from './host-ui-config-dispatcher'
import {
  dispatchDesktopRelayMachineOperation,
  isDesktopRelayMachineChannel,
} from './host-ui-desktop-relay-dispatcher'
import {
  dispatchGitMachineOperation,
  dispatchHostUiGitOperation,
  isGitMachineChannel,
  isHostUiGitChannel,
} from './host-ui-git-dispatcher'
import { invalidHostUiInput } from './host-ui-operation-validation'
import {
  dispatchHostUiProviderSignInOperation,
  dispatchProviderSignInMachineOperation,
  isHostUiProviderSignInChannel,
  isProviderSignInMachineChannel,
} from './host-ui-provider-sign-in-dispatcher'
import { raceHostUiRequestWithSignal } from './host-ui-request-cancellation'
import {
  dispatchHostUiTerminalOperation,
  dispatchTerminalMachineOperation,
  isHostUiTerminalChannel,
  isTerminalMachineChannel,
} from './host-ui-terminal-dispatcher'
import {
  dispatchHostUiWorkspaceFilesOperation,
  dispatchWorkspaceFilesMachineOperation,
  isHostUiWorkspaceFilesChannel,
  isWorkspaceFilesMachineChannel,
} from './host-ui-workspace-files-dispatcher'

/** Machine work the Session Host owns from revision 35 (ADR 0079), routed to its area. */
export const isHostUiRevision35Channel = areaChannelGuard(HOST_UI_REVISION_35_REQUIRED_CHANNELS)

export function dispatchHostUiRevision35Operation(
  channel: HostUiRevision35Channel,
  args: readonly unknown[],
  context: HostUiDispatchContext,
) {
  if (isHostUiGitChannel(channel)) return dispatchHostUiGitOperation(channel, args, context)
  if (isHostUiTerminalChannel(channel)) {
    return dispatchHostUiTerminalOperation(channel, args, context)
  }
  if (isHostUiWorkspaceFilesChannel(channel)) {
    return dispatchHostUiWorkspaceFilesOperation(channel, args, context)
  }
  if (isHostUiProviderSignInChannel(channel)) {
    return dispatchHostUiProviderSignInOperation(channel, args, context)
  }
  if (isHostUiAttachmentsChannel(channel)) {
    return dispatchHostUiAttachmentsOperation(channel, args, context)
  }
  if (isHostUiConfigChannel(channel)) return dispatchHostUiConfigOperation(channel, args, context)
  return unroutedAreaChannel(channel)
}

function dispatchMachineChannel(
  channel: MachineGuiChannel,
  args: readonly unknown[],
  context: HostMachineDispatchContext,
) {
  if (isGitMachineChannel(channel)) return dispatchGitMachineOperation(channel, args, context)
  if (isTerminalMachineChannel(channel)) {
    return dispatchTerminalMachineOperation(channel, args, context)
  }
  if (isWorkspaceFilesMachineChannel(channel)) {
    return dispatchWorkspaceFilesMachineOperation(channel, args, context)
  }
  if (isProviderSignInMachineChannel(channel)) {
    return dispatchProviderSignInMachineOperation(channel, args, context)
  }
  if (isAttachmentsMachineChannel(channel)) {
    return dispatchAttachmentsMachineOperation(channel, args, context)
  }
  if (isConfigMachineChannel(channel)) return dispatchConfigMachineOperation(channel, args, context)
  if (isDesktopRelayMachineChannel(channel)) {
    return dispatchDesktopRelayMachineOperation(channel, args, context)
  }
  return unroutedAreaChannel(channel)
}

/**
 * Answers one `machine` frame from the persistent desktop connection. Only the desktop app sends
 * them: they act on this computer's files, processes and credentials, as its window did before.
 */
export function dispatchHostMachineRequest(input: {
  readonly caller: LocalSessionCallerIdentity
  readonly channel: string
  readonly args: readonly HostUiWireValue[]
  readonly context: HostMachineDispatchContext
}) {
  const operation = Effect.gen(function* () {
    if (input.caller.callerId !== 'gui:local-user' || input.caller.profileAuthority) {
      return yield* invalidHostUiInput('Machine requests are only available to the desktop app.')
    }
    const channel = input.channel
    if (!isMachineGuiChannel(channel)) {
      return yield* invalidHostUiInput(`No Session Host operation answers "${channel}".`)
    }
    const args = input.args.map((argument) =>
      argument.kind === 'undefined' ? undefined : argument.value,
    )
    const result: unknown = yield* dispatchMachineChannel(channel, args, input.context)
    return {
      contract: 'machine-v1' as const,
      channel: input.channel,
      result:
        result === undefined
          ? { kind: 'undefined' as const }
          : { kind: 'value' as const, value: toHostUiJsonValue(result) },
    }
  })
  return raceHostUiRequestWithSignal(operation, input.context.signal)
}
