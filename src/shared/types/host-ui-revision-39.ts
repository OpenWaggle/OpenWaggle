import type { IpcInvokeChannel } from './ipc'

/**
 * Revision 39 (issue #671, ADR 0096): installing extensions from npm, git, a zip or a folder,
 * updating them from that source, removing them, and listing what is installed with where it came
 * from, and reading the published extension list for Browse (`extensions:directory`). The desktop
 * app's install box and Browse, and `openwaggle extensions`, use them; a local-machine caller
 * without a profile may, as for the MCP channels. A revision-38 Host does not know them.
 *
 * Revision 39 also removes extension Trust (ADR 0096): `extensions:set-trusted`,
 * `extensions:accept-update`, `extensions:approve-build` and `extensions:reload` are gone, and the
 * package view's lifecycle is `{ enabled, running, buildStatus, buildLog, loadFailed, diagnostics }`
 * with no Trust fields. A revision-38 window would call channels this Host no longer has.
 */
export const HOST_UI_REVISION_39_EXTENSION_INSTALL_CHANNELS = [
  'extensions:install',
  'extensions:update',
  'extensions:uninstall',
  'extensions:list-installed',
  'extensions:directory',
] as const satisfies readonly IpcInvokeChannel[]

export type HostUiExtensionInstallChannel =
  (typeof HOST_UI_REVISION_39_EXTENSION_INSTALL_CHANNELS)[number]

/**
 * Revision 39 also carries report wake (ADR 0030 & ADR 0059 amendments), added before 39 shipped:
 * `sessions:wake-for-pending-reports` lets the desktop user wake an idle Session from the Hive
 * panel to read its pending FYI reports without sending a user prompt. It is kept apart from the
 * extension list because that list also admits a local-machine caller without a profile.
 */
export const HOST_UI_REVISION_39_REPORT_WAKE_CHANNELS = [
  'sessions:wake-for-pending-reports',
] as const satisfies readonly IpcInvokeChannel[]

/**
 * Revision 39 also carries Parallel Waggle (ADR 0100), added before 39 shipped: the Lineups and
 * page-wide defaults the Waggle Mode page edits, and the Host-owned group of peer root Sessions
 * with the commands that create it, fuse it, keep one member of it, archive it, detach a member
 * or start an Attempt held back by its Workspace setup again.
 */
export const HOST_UI_REVISION_39_PARALLEL_WAGGLE_CHANNELS = [
  'parallel-waggle:list-lineups',
  'parallel-waggle:save-lineup',
  'parallel-waggle:delete-lineup',
  'parallel-waggle:get-defaults',
  'parallel-waggle:set-defaults',
  'parallel-waggle:list-groups',
  'parallel-waggle:get-group',
  'parallel-waggle:create-group',
  'parallel-waggle:add-attempt',
  'parallel-waggle:start-fusion',
  'parallel-waggle:keep',
  'parallel-waggle:archive-group',
  'parallel-waggle:detach-member',
  'parallel-waggle:retry-attempt',
  'parallel-waggle:rename-group',
] as const satisfies readonly IpcInvokeChannel[]

export const HOST_UI_REVISION_39_REQUIRED_CHANNELS = [
  ...HOST_UI_REVISION_39_EXTENSION_INSTALL_CHANNELS,
  ...HOST_UI_REVISION_39_REPORT_WAKE_CHANNELS,
  ...HOST_UI_REVISION_39_PARALLEL_WAGGLE_CHANNELS,
] as const satisfies readonly IpcInvokeChannel[]

/** Those that only read: replayed after an ambiguous failure and answered while the Host drains. */
export const HOST_UI_REVISION_39_READ_ONLY_CHANNELS = [
  'parallel-waggle:list-lineups',
  'parallel-waggle:get-defaults',
  'parallel-waggle:list-groups',
  'parallel-waggle:get-group',
] as const satisfies readonly (typeof HOST_UI_REVISION_39_REQUIRED_CHANNELS)[number][]

/**
 * Channels that change state but start no work: a draining Host still answers them. Saving or
 * deleting a Lineup and setting the defaults are one short file write each. The group commands
 * start or move Sessions and worktrees, so a draining Host refuses them.
 */
export const HOST_UI_REVISION_39_SETTLING_CHANNELS = [
  'parallel-waggle:save-lineup',
  'parallel-waggle:delete-lineup',
  'parallel-waggle:set-defaults',
  'parallel-waggle:rename-group',
] as const satisfies readonly Exclude<
  (typeof HOST_UI_REVISION_39_REQUIRED_CHANNELS)[number],
  (typeof HOST_UI_REVISION_39_READ_ONLY_CHANNELS)[number]
>[]
