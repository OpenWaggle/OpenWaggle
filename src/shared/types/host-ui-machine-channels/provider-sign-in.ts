import type { IpcInvokeChannel } from '../ipc'

/**
 * Provider sign-in, credential and web search key channels the Session Host answers from revision
 * 35 (ADR 0079, package E). The window relays each with `hostHandle`, and
 * `host-ui-provider-sign-in-dispatcher.ts` routes it.
 */
export const HOST_UI_REVISION_35_PROVIDER_SIGN_IN_CHANNELS = [
  'auth:start-oauth',
  'auth:submit-code',
  'auth:cancel-oauth',
  'auth:set-api-key',
  'auth:disconnect',
  'auth:get-account-info',
  'auth:get-account-infos',
  'web-search:list-keys',
  'web-search:save-key',
  'web-search:remove-key',
] as const satisfies readonly IpcInvokeChannel[]

/**
 * Those that only read: replayed after an ambiguous failure and answered while the Host drains.
 * Reading an account may refresh its expired token through Pi, which a second read repeats
 * harmlessly; it also announces a sign-in in progress again, for a window opened during it.
 */
export const HOST_UI_REVISION_35_PROVIDER_SIGN_IN_READ_ONLY_CHANNELS = [
  'auth:get-account-info',
  'auth:get-account-infos',
  'web-search:list-keys',
] as const satisfies readonly (typeof HOST_UI_REVISION_35_PROVIDER_SIGN_IN_CHANNELS)[number][]

/**
 * Channels that change state but start no work: a draining Host still answers them. Answering or
 * cancelling a sign-in ends one that holds the drain open, and saving or removing a key or an API
 * key is one short file write. A new `auth:start-oauth` stays refused, since it would hold the
 * drain open until the person finishes signing in.
 */
export const HOST_UI_REVISION_35_PROVIDER_SIGN_IN_SETTLING_CHANNELS = [
  'auth:submit-code',
  'auth:cancel-oauth',
  'auth:set-api-key',
  'auth:disconnect',
  'web-search:save-key',
  'web-search:remove-key',
] as const satisfies readonly Exclude<
  (typeof HOST_UI_REVISION_35_PROVIDER_SIGN_IN_CHANNELS)[number],
  (typeof HOST_UI_REVISION_35_PROVIDER_SIGN_IN_READ_ONLY_CHANNELS)[number]
>[]

/** Arguments existing channels gain in revision 35, as the argument count that needs it. */
export const HOST_UI_REVISION_35_PROVIDER_SIGN_IN_ARGUMENT_COUNTS = {} as const satisfies Partial<
  Record<IpcInvokeChannel, number>
>

/**
 * Channels the window sends as `machine` frames on its persistent connection (`machineHandle`):
 * frames on one lane run in order, lanes run side by side, and a reply may open a machine stream.
 */
export const MACHINE_V1_PROVIDER_SIGN_IN_CHANNELS = [
  // The desktop app's one move of the keychain-sealed Host secrets (ADR 0090).
  'secrets:import-sealed',
] as const satisfies readonly IpcInvokeChannel[]

/** Machine channels a person drives by typing or watching; they never hold background work off. */
export const MACHINE_V1_PROVIDER_SIGN_IN_INTERACTIVE_CHANNELS =
  [] as const satisfies readonly (typeof MACHINE_V1_PROVIDER_SIGN_IN_CHANNELS)[number][]

/**
 * Machine channels that only read. With the interactive ones, the Host still answers them while
 * it drains for an update, so an open terminal or file view keeps working until it stops.
 */
export const MACHINE_V1_PROVIDER_SIGN_IN_READ_ONLY_CHANNELS =
  [] as const satisfies readonly (typeof MACHINE_V1_PROVIDER_SIGN_IN_CHANNELS)[number][]
