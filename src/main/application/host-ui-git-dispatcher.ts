import {
  HOST_UI_REVISION_35_GIT_CHANNELS,
  MACHINE_V1_GIT_CHANNELS,
} from '@shared/types/host-ui-machine-channels/git'
import * as Effect from 'effect/Effect'
import { lazyModule } from '../utils/lazy-module'
import type { HostMachineDispatchContext, HostUiDispatchContext } from './host-machine-connection'
import { areaChannelGuard, unroutedAreaChannel } from './host-ui-area-dispatch'
import type { HostUiGitChannel, HostUiGitError, HostUiGitServices } from './host-ui-git-operations'

/** Git and source control in the Session Host (ADR 0079, package C). */
export const isHostUiGitChannel = areaChannelGuard(HOST_UI_REVISION_35_GIT_CHANNELS)
export const isGitMachineChannel = areaChannelGuard(MACHINE_V1_GIT_CHANNELS)

// Every process loads the main bundle's static graph, so Git loads on the first Git request.
const loadGitOperations = lazyModule(() => import('./host-ui-git-operations'))

export function dispatchHostUiGitOperation(
  channel: HostUiGitChannel,
  args: readonly unknown[],
  _context: HostUiDispatchContext,
) {
  const operation: Effect.Effect<unknown, HostUiGitError, HostUiGitServices> = Effect.promise(
    loadGitOperations,
  ).pipe(Effect.flatMap((operations) => operations.runHostUiGitOperation(channel, args)))
  return operation
}

export function dispatchGitMachineOperation(
  channel: (typeof MACHINE_V1_GIT_CHANNELS)[number],
  _args: readonly unknown[],
  _context: HostMachineDispatchContext,
) {
  return unroutedAreaChannel(channel)
}
