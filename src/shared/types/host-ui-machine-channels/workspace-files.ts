import type { IpcInvokeChannel } from '../ipc'

/**
 * Workspace file and composer suggestion channels the Session Host answers from revision 34
 * (ADR 0079, package D). The window relays each with `hostHandle`, and
 * `host-ui-workspace-files-dispatcher.ts` routes it.
 */
export const HOST_UI_REVISION_34_WORKSPACE_FILES_CHANNELS =
  [] as const satisfies readonly IpcInvokeChannel[]

/** Those that only read: replayed after an ambiguous failure and answered while the Host drains. */
export const HOST_UI_REVISION_34_WORKSPACE_FILES_READ_ONLY_CHANNELS =
  [] as const satisfies readonly (typeof HOST_UI_REVISION_34_WORKSPACE_FILES_CHANNELS)[number][]

/** Arguments existing channels gain in revision 34, as the argument count that needs it. */
export const HOST_UI_REVISION_34_WORKSPACE_FILES_ARGUMENT_COUNTS = {} as const satisfies Partial<
  Record<IpcInvokeChannel, number>
>

/**
 * Channels the window sends as `machine` frames on its persistent connection (`machineHandle`):
 * frames on one lane run in order, lanes run side by side, and a reply may open a machine stream.
 */
export const MACHINE_V1_WORKSPACE_FILES_CHANNELS = [] as const satisfies readonly IpcInvokeChannel[]

/** Machine channels a person drives by typing or watching; they never hold background work off. */
export const MACHINE_V1_WORKSPACE_FILES_INTERACTIVE_CHANNELS =
  [] as const satisfies readonly (typeof MACHINE_V1_WORKSPACE_FILES_CHANNELS)[number][]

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
export const HOST_UI_REVISION_34_WORKSPACE_FILES_SETTLING_CHANNELS =
  [] as const satisfies readonly Exclude<
    (typeof HOST_UI_REVISION_34_WORKSPACE_FILES_CHANNELS)[number],
    (typeof HOST_UI_REVISION_34_WORKSPACE_FILES_READ_ONLY_CHANNELS)[number]
  >[]
