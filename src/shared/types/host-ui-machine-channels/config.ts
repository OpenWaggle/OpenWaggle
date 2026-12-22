import type { IpcInvokeChannel } from '../ipc'

/**
 * Pi and project configuration channels the Session Host answers from revision 35 (ADR 0079,
 * package G). The window relays each with `hostHandle`, and `host-ui-config-dispatcher.ts` routes
 * it.
 */
export const HOST_UI_REVISION_35_CONFIG_CHANNELS = [
  'waggle-presets:list',
  'waggle-presets:save',
  'waggle-presets:delete',
  'pi-settings:get-tree-filter-mode',
  'pi-settings:set-tree-filter-mode',
  'pi-settings:get-branch-summary-skip-prompt',
  'standards:get-status',
  'standards:get-effective-agents',
  'authorization-grants:list',
  'usage-cost:get-view',
  'usage-cost:get-sessions',
  // Revision 40 (`HOST_UI_REVISION_40_REQUIRED_CHANNELS`): one Usage layout of the page.
  'usage-cost:get-layout',
  'access-profiles:manage',
  // The Host halves of channels whose dialog or client facts stay in the window.
  'feedback:get-host-diagnostics',
  'syntax-themes:list-project',
  'project:canonicalize-path',
] as const satisfies readonly IpcInvokeChannel[]

/** Those that only read: replayed after an ambiguous failure and answered while the Host drains. */
export const HOST_UI_REVISION_35_CONFIG_READ_ONLY_CHANNELS = [
  'waggle-presets:list',
  'pi-settings:get-tree-filter-mode',
  'pi-settings:get-branch-summary-skip-prompt',
  'standards:get-status',
  'standards:get-effective-agents',
  'authorization-grants:list',
  'usage-cost:get-view',
  'usage-cost:get-sessions',
  'usage-cost:get-layout',
  'feedback:get-host-diagnostics',
  'syntax-themes:list-project',
  'project:canonicalize-path',
] as const satisfies readonly (typeof HOST_UI_REVISION_35_CONFIG_CHANNELS)[number][]

/** Arguments existing channels gain in revision 35, as the argument count that needs it. */
export const HOST_UI_REVISION_35_CONFIG_ARGUMENT_COUNTS = {} as const satisfies Partial<
  Record<IpcInvokeChannel, number>
>

/**
 * Channels the window sends as `machine` frames on its persistent connection (`machineHandle`):
 * frames on one lane run in order, lanes run side by side, and a reply may open a machine stream.
 */
export const MACHINE_V1_CONFIG_CHANNELS = [] as const satisfies readonly IpcInvokeChannel[]

/** Machine channels a person drives by typing or watching; they never hold background work off. */
export const MACHINE_V1_CONFIG_INTERACTIVE_CHANNELS =
  [] as const satisfies readonly (typeof MACHINE_V1_CONFIG_CHANNELS)[number][]

/**
 * Machine channels that only read. With the interactive ones, the Host still answers them while
 * it drains for an update, so an open terminal or file view keeps working until it stops.
 */
export const MACHINE_V1_CONFIG_READ_ONLY_CHANNELS =
  [] as const satisfies readonly (typeof MACHINE_V1_CONFIG_CHANNELS)[number][]

/**
 * Channels that change state but start no work: a draining Host still answers them. Saving or
 * deleting a preset and setting the tree filter are one short file write each.
 * `access-profiles:manage` stays refused: it stages, records and installs a credential, which
 * `local-access-v1` from the CLI is refused for during a drain as well.
 */
export const HOST_UI_REVISION_35_CONFIG_SETTLING_CHANNELS = [
  'waggle-presets:save',
  'waggle-presets:delete',
  'pi-settings:set-tree-filter-mode',
] as const satisfies readonly Exclude<
  (typeof HOST_UI_REVISION_35_CONFIG_CHANNELS)[number],
  (typeof HOST_UI_REVISION_35_CONFIG_READ_ONLY_CHANNELS)[number]
>[]
