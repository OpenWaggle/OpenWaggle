import type { IpcInvokeChannel } from '../ipc'

/**
 * Workspace file and composer suggestion channels the Session Host answers from revision 34
 * (ADR 0079, package D). The window relays each with `hostHandle`, and
 * `host-ui-workspace-files-dispatcher.ts` routes it. Opening a file in an external editor,
 * listing those editors and revealing an entry stay in the window until stage 2 decides where
 * they run.
 */
export const HOST_UI_REVISION_34_WORKSPACE_FILES_CHANNELS = [
  'workspace-files:search',
  'workspace-files:search-content',
  'workspace-files:cancel-content-search',
  'workspace-files:read',
  'workspace-files:read-with-encoding',
  'workspace-files:read-page',
  'workspace-files:write',
  'workspace-files:apply-document-edits',
  'workspace-files:create-entry',
  'workspace-files:move-entry',
  'workspace-files:duplicate-entry',
  'workspace-files:trash-entry',
  'composer:file-suggest',
] as const satisfies readonly IpcInvokeChannel[]

/** Those that only read: replayed after an ambiguous failure and answered while the Host drains. */
export const HOST_UI_REVISION_34_WORKSPACE_FILES_READ_ONLY_CHANNELS = [
  'workspace-files:search',
  'workspace-files:search-content',
  'workspace-files:read',
  'workspace-files:read-with-encoding',
  'workspace-files:read-page',
  'composer:file-suggest',
] as const satisfies readonly (typeof HOST_UI_REVISION_34_WORKSPACE_FILES_CHANNELS)[number][]

/**
 * Arguments existing channels gain in revision 34, as the argument count that needs it. The
 * window adds the content search's owner to `search-content` and `cancel-content-search`, but
 * both channels reach the Host only from revision 34, so no count marks it.
 */
export const HOST_UI_REVISION_34_WORKSPACE_FILES_ARGUMENT_COUNTS = {} as const satisfies Partial<
  Record<IpcInvokeChannel, number>
>

/**
 * Channels the window sends as `machine` frames on its persistent connection (`machineHandle`):
 * frames on one lane run in order, lanes run side by side, and a reply may open a machine stream.
 * A watch opens one `workspace-files-changed` stream; an unwatch closes it by its stream id.
 */
export const MACHINE_V1_WORKSPACE_FILES_CHANNELS = [
  'workspace-files:watch',
  'workspace-files:unwatch',
] as const satisfies readonly IpcInvokeChannel[]

/** Machine channels a person drives by typing or watching; they never hold background work off. */
export const MACHINE_V1_WORKSPACE_FILES_INTERACTIVE_CHANNELS = [
  'workspace-files:watch',
  'workspace-files:unwatch',
] as const satisfies readonly (typeof MACHINE_V1_WORKSPACE_FILES_CHANNELS)[number][]

/**
 * Machine channels that only read. With the interactive ones, the Host still answers them while
 * it drains for an update, so an open terminal or file view keeps working until it stops.
 */
export const MACHINE_V1_WORKSPACE_FILES_READ_ONLY_CHANNELS =
  [] as const satisfies readonly (typeof MACHINE_V1_WORKSPACE_FILES_CHANNELS)[number][]

/**
 * Channels that change state but start no work, such as answering or cancelling work already
 * running: a draining Host still answers them, so a person can end what holds the drain open.
 */
export const HOST_UI_REVISION_34_WORKSPACE_FILES_SETTLING_CHANNELS = [
  // Ends a content search already running.
  'workspace-files:cancel-content-search',
  // Saving an open file is one short write, and an update can wait hours for a Run to end.
  'workspace-files:write',
  'workspace-files:apply-document-edits',
  // One short change in the tree each: a new empty file or folder, a rename, a move to the Trash.
  'workspace-files:create-entry',
  'workspace-files:move-entry',
  'workspace-files:trash-entry',
  // Not `workspace-files:duplicate-entry`: it copies a whole folder, which can take minutes, so a
  // draining Host refuses it and the person duplicates again after the update.
] as const satisfies readonly Exclude<
  (typeof HOST_UI_REVISION_34_WORKSPACE_FILES_CHANNELS)[number],
  (typeof HOST_UI_REVISION_34_WORKSPACE_FILES_READ_ONLY_CHANNELS)[number]
>[]
