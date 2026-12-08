import { match } from '@diegogbrisa/ts-match'
import {
  HOST_UI_REVISION_34_WORKSPACE_FILES_CHANNELS,
  MACHINE_V1_WORKSPACE_FILES_CHANNELS,
} from '@shared/types/host-ui-machine-channels/workspace-files'
import * as Effect from 'effect/Effect'
import type { HostMachineDispatchContext, HostUiDispatchContext } from './host-machine-connection'
import { areaChannelGuard } from './host-ui-area-dispatch'
import { oneInput, requireHostUiArgCount, twoInputs } from './host-ui-operation-validation'
import {
  applyWorkspaceDocumentEditsOperation,
  cancelWorkspaceContentSearchOperation,
  createWorkspaceEntryOperation,
  duplicateWorkspaceEntryOperation,
  moveWorkspaceEntryOperation,
  readWorkspaceFileOperation,
  readWorkspaceFilePageOperation,
  readWorkspaceFileWithEncodingOperation,
  searchWorkspaceContentOperation,
  searchWorkspaceFilesOperation,
  suggestComposerFilesOperation,
  trashWorkspaceEntryOperation,
  writeWorkspaceFileOperation,
} from './host-workspace-file-operations'
import {
  unwatchWorkspaceFilesOperation,
  watchWorkspaceFilesOperation,
} from './host-workspace-file-watch'

const THREE_ARGUMENTS = 3
const FOUR_ARGUMENTS = 4

/** Workspace files and composer suggestions in the Session Host (ADR 0079, package D). */
export const isHostUiWorkspaceFilesChannel = areaChannelGuard(
  HOST_UI_REVISION_34_WORKSPACE_FILES_CHANNELS,
)
export const isWorkspaceFilesMachineChannel = areaChannelGuard(MACHINE_V1_WORKSPACE_FILES_CHANNELS)

/** Runs `operation` with exactly `count` of the call's arguments, in order. */
function inputs<A, E, R>(
  args: readonly unknown[],
  count: number,
  operation: (...inputs: unknown[]) => Effect.Effect<A, E, R>,
) {
  return Effect.gen(function* () {
    yield* requireHostUiArgCount(args, count)
    return yield* operation(...args)
  })
}

export function dispatchHostUiWorkspaceFilesOperation(
  channel: (typeof HOST_UI_REVISION_34_WORKSPACE_FILES_CHANNELS)[number],
  args: readonly unknown[],
  _context: HostUiDispatchContext,
) {
  return match(channel)
    .with('workspace-files:search', () =>
      inputs(args, THREE_ARGUMENTS, searchWorkspaceFilesOperation),
    )
    .with('workspace-files:search-content', () =>
      inputs(args, FOUR_ARGUMENTS, searchWorkspaceContentOperation),
    )
    .with('workspace-files:cancel-content-search', () =>
      twoInputs(args, cancelWorkspaceContentSearchOperation),
    )
    .with('workspace-files:read', () => twoInputs(args, readWorkspaceFileOperation))
    .with('workspace-files:read-with-encoding', () =>
      inputs(args, THREE_ARGUMENTS, readWorkspaceFileWithEncodingOperation),
    )
    .with('workspace-files:read-page', () =>
      inputs(args, FOUR_ARGUMENTS, readWorkspaceFilePageOperation),
    )
    .with('workspace-files:write', () => oneInput(args, writeWorkspaceFileOperation))
    .with('workspace-files:apply-document-edits', () =>
      oneInput(args, applyWorkspaceDocumentEditsOperation),
    )
    .with('workspace-files:create-entry', () => oneInput(args, createWorkspaceEntryOperation))
    .with('workspace-files:move-entry', () => oneInput(args, moveWorkspaceEntryOperation))
    .with('workspace-files:duplicate-entry', () => oneInput(args, duplicateWorkspaceEntryOperation))
    .with('workspace-files:trash-entry', () => oneInput(args, trashWorkspaceEntryOperation))
    .with('composer:file-suggest', () => twoInputs(args, suggestComposerFilesOperation))
    .exhaustive()
}

export function dispatchWorkspaceFilesMachineOperation(
  channel: (typeof MACHINE_V1_WORKSPACE_FILES_CHANNELS)[number],
  args: readonly unknown[],
  context: HostMachineDispatchContext,
) {
  return match(channel)
    .with('workspace-files:watch', () =>
      oneInput(args, (projectPath) => watchWorkspaceFilesOperation(projectPath, context)),
    )
    .with('workspace-files:unwatch', () =>
      oneInput(args, (streamId) => unwatchWorkspaceFilesOperation(streamId, context)),
    )
    .exhaustive()
}
