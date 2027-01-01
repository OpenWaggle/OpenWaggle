import { HOST_UI_REVISION_40_SOURCE_CONTROL_TOKEN_CHANNELS } from '../host-ui-revision-40'
import type { IpcInvokeChannel } from '../ipc'

/**
 * Git and source-control channels the Session Host answers from revision 35 (ADR 0079, package C).
 * The window relays each with `hostHandle`, and `host-ui-git-dispatcher.ts` routes it. Revert all
 * and stacked actions ask the person first, so the window runs them as a candidate or plan, its
 * own dialog, then the confirmed call.
 */
export const HOST_UI_REVISION_35_GIT_CHANNELS = [
  'git:status',
  'git:diff',
  'git:branch-diff',
  'git:commit',
  'git:branches:list',
  'git:branches:validate-name',
  'git:branches:checkout',
  'git:branches:create',
  'git:working-tree:stage-all',
  'git:working-tree:revert-all-candidate',
  'git:working-tree:revert-all-confirmed',
  'git:worktrees:list',
  'git:worktrees:check',
  'git:vcs-status:local',
  'git:vcs-status:remote',
  'git:stacked-action:plan',
  'git:stacked-action:run-confirmed',
  'git:stacked-action:cancel',
  'git:change-request:preflight',
  'git:change-request:list',
  'git:change-request:checkout',
  'source-control:hosts',
  'source-control:open-destination',
  'source-control:refresh-status',
  'source-control:configure',
] as const satisfies readonly IpcInvokeChannel[]

/**
 * Revision 47 adds the unified review diff's Host reads and writes: the combined branch +
 * working-tree diff (`git:all-diff`) and per-file / per-section Stage, Unstage and Revert of the
 * working tree (`git:working-tree:mutate`). Revisions up to 45 lack them (43 shipped in
 * v1.0.0-beta.61), so an older Host has neither channel and the window narrows to 47: an older client is
 * refused, and a revision-47 app that finds an older Host waits for it to drain
 * (`host_upgrade_pending`). Revision 46 is taken by another branch.
 */
export const HOST_UI_REVISION_47_GIT_REVIEW_CHANNELS = [
  'git:all-diff',
  'git:working-tree:mutate',
] as const satisfies readonly IpcInvokeChannel[]

export const HOST_UI_REVISION_47_READ_ONLY_CHANNELS = [
  'git:all-diff',
] as const satisfies readonly (typeof HOST_UI_REVISION_47_GIT_REVIEW_CHANNELS)[number][]

export const HOST_UI_REVISION_47_REQUIRED_CHANNELS = [
  ...HOST_UI_REVISION_47_GIT_REVIEW_CHANNELS,
] as const satisfies readonly IpcInvokeChannel[]

/** Every Git and source-control channel the Session Host answers, whatever revision added it. */
export const HOST_UI_GIT_CHANNELS = [
  ...HOST_UI_REVISION_35_GIT_CHANNELS,
  ...HOST_UI_REVISION_40_SOURCE_CONTROL_TOKEN_CHANNELS,
  ...HOST_UI_REVISION_47_GIT_REVIEW_CHANNELS,
] as const satisfies readonly IpcInvokeChannel[]

/** Those that only read: replayed after an ambiguous failure and answered while the Host drains. */
export const HOST_UI_REVISION_35_GIT_READ_ONLY_CHANNELS = [
  'git:status',
  'git:diff',
  'git:branch-diff',
  'git:branches:list',
  'git:branches:validate-name',
  'git:working-tree:revert-all-candidate',
  'git:worktrees:list',
  'git:worktrees:check',
  'git:vcs-status:local',
  'git:vcs-status:remote',
  'git:stacked-action:plan',
  'git:change-request:preflight',
  'git:change-request:list',
  'source-control:hosts',
  'source-control:open-destination',
] as const satisfies readonly (typeof HOST_UI_REVISION_35_GIT_CHANNELS)[number][]

/** Arguments existing channels gain in revision 35, as the argument count that needs it. */
export const HOST_UI_REVISION_35_GIT_ARGUMENT_COUNTS = {} as const satisfies Partial<
  Record<IpcInvokeChannel, number>
>

/**
 * Channels the window sends as `machine` frames on its persistent connection (`machineHandle`):
 * frames on one lane run in order, lanes run side by side, and a reply may open a machine stream.
 */
export const MACHINE_V1_GIT_CHANNELS = [] as const satisfies readonly IpcInvokeChannel[]

/** Machine channels a person drives by typing or watching; they never hold background work off. */
export const MACHINE_V1_GIT_INTERACTIVE_CHANNELS =
  [] as const satisfies readonly (typeof MACHINE_V1_GIT_CHANNELS)[number][]

/**
 * Machine channels that only read. With the interactive ones, the Host still answers them while
 * it drains for an update, so an open terminal or file view keeps working until it stops.
 */
export const MACHINE_V1_GIT_READ_ONLY_CHANNELS =
  [] as const satisfies readonly (typeof MACHINE_V1_GIT_CHANNELS)[number][]

/**
 * Channels that change state but start no work, such as answering or cancelling work already
 * running: a draining Host still answers them, so a person can end what holds the drain open.
 */
export const HOST_UI_REVISION_35_GIT_SETTLING_CHANNELS = [
  'git:stacked-action:cancel',
] as const satisfies readonly Exclude<
  (typeof HOST_UI_REVISION_35_GIT_CHANNELS)[number],
  (typeof HOST_UI_REVISION_35_GIT_READ_ONLY_CHANNELS)[number]
>[]
