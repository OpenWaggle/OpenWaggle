import type { IpcInvokeChannel } from '../ipc'

/**
 * Terminal channels the Session Host answers over Host UI connections from revision 34 (ADR 0079,
 * package B). Terminals use the persistent machine connection instead, so this stays empty.
 */
export const HOST_UI_REVISION_34_TERMINAL_CHANNELS =
  [] as const satisfies readonly IpcInvokeChannel[]

/** Those that only read: replayed after an ambiguous failure and answered while the Host drains. */
export const HOST_UI_REVISION_34_TERMINAL_READ_ONLY_CHANNELS =
  [] as const satisfies readonly (typeof HOST_UI_REVISION_34_TERMINAL_CHANNELS)[number][]

/** Arguments existing channels gain in revision 34, as the argument count that needs it. */
export const HOST_UI_REVISION_34_TERMINAL_ARGUMENT_COUNTS = {} as const satisfies Partial<
  Record<IpcInvokeChannel, number>
>

/**
 * Channels the window sends as `machine` frames on its persistent connection (`machineHandle`):
 * frames on one lane run in order, lanes run side by side, and a reply may open a machine stream.
 */
export const MACHINE_V1_TERMINAL_CHANNELS = [
  'terminal:get-activity-snapshot',
  'terminal:open',
  'terminal:detach',
  'terminal:resize',
  'terminal:clear',
  'terminal:restart',
  'terminal:assess-close',
  'terminal:close',
  'terminal:write',
  'terminal:send-input-now',
  'terminal:migrate-owner',
  'terminal:detach-surface',
  'terminal:close-all',
  'terminal:read-in-doubt',
  'terminal:recover-in-doubt',
] as const satisfies readonly IpcInvokeChannel[]

/**
 * Machine channels a person drives by typing or watching; they never hold background work off.
 * Detaching only lets go of a pane. `terminal:close-all` is the desktop app's clean quit, which
 * must still close terminals while the Host drains for an update.
 */
export const MACHINE_V1_TERMINAL_INTERACTIVE_CHANNELS = [
  'terminal:write',
  'terminal:resize',
  'terminal:send-input-now',
  'terminal:detach',
  'terminal:detach-surface',
  'terminal:close-all',
] as const satisfies readonly (typeof MACHINE_V1_TERMINAL_CHANNELS)[number][]

/**
 * Machine channels that only read. With the interactive ones, the Host still answers them while
 * it drains for an update, so an open terminal or file view keeps working until it stops.
 */
export const MACHINE_V1_TERMINAL_READ_ONLY_CHANNELS = [
  'terminal:get-activity-snapshot',
  'terminal:assess-close',
  'terminal:read-in-doubt',
] as const satisfies readonly (typeof MACHINE_V1_TERMINAL_CHANNELS)[number][]

/**
 * Channels that change state but start no work, such as answering or cancelling work already
 * running: a draining Host still answers them, so a person can end what holds the drain open.
 */
export const HOST_UI_REVISION_34_TERMINAL_SETTLING_CHANNELS =
  [] as const satisfies readonly Exclude<
    (typeof HOST_UI_REVISION_34_TERMINAL_CHANNELS)[number],
    (typeof HOST_UI_REVISION_34_TERMINAL_READ_ONLY_CHANNELS)[number]
  >[]
