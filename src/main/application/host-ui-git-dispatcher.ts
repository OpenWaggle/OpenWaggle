import {
  HOST_UI_REVISION_35_GIT_CHANNELS,
  MACHINE_V1_GIT_CHANNELS,
} from '@shared/types/host-ui-machine-channels/git'
import { HOST_UI_REVISION_40_SOURCE_CONTROL_TOKEN_CHANNELS } from '@shared/types/host-ui-revision-40'
import { HOST_UI_REVISION_47_GIT_REVIEW_CHANNELS } from '@shared/types/host-ui-machine-channels/git'
import * as Effect from 'effect/Effect'
import { lazyModule } from '../utils/lazy-module'
import type { HostMachineDispatchContext, HostUiDispatchContext } from './host-machine-connection'
import { areaChannelGuard, unroutedAreaChannel } from './host-ui-area-dispatch'
import type { HostUiGitChannel, HostUiGitError, HostUiGitServices } from './host-ui-git-operations'

/** Git and source control in the Session Host (ADR 0079, package C). */
export const isHostUiGitChannel = areaChannelGuard(HOST_UI_REVISION_35_GIT_CHANNELS)
/** Settings > Connections > Source control tokens (revision 40, ADR 0098). */
export const isHostUiSourceControlTokenChannel = areaChannelGuard(
  HOST_UI_REVISION_40_SOURCE_CONTROL_TOKEN_CHANNELS,
)
/** Revision 47 combined branch + working-tree diff and per-item working-tree mutations. */
export const isHostUiGitDiffChannel = areaChannelGuard(HOST_UI_REVISION_47_GIT_REVIEW_CHANNELS)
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

/** A source-control token channel, answered by the same lazily loaded Git operations. */
export function dispatchHostUiSourceControlTokenOperation(
  channel: (typeof HOST_UI_REVISION_40_SOURCE_CONTROL_TOKEN_CHANNELS)[number],
  args: readonly unknown[],
) {
  const operation: Effect.Effect<unknown, HostUiGitError, HostUiGitServices> = Effect.promise(
    loadGitOperations,
  ).pipe(Effect.flatMap((operations) => operations.runHostUiGitOperation(channel, args)))
  return operation
}

/** A revision-47 Git diff or per-item working-tree mutation channel. */
export function dispatchHostUiGitDiffOperation(
  channel: (typeof HOST_UI_REVISION_47_GIT_REVIEW_CHANNELS)[number],
  args: readonly unknown[],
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
