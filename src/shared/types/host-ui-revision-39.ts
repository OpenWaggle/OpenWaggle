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
export const HOST_UI_REVISION_39_REQUIRED_CHANNELS = [
  'extensions:install',
  'extensions:update',
  'extensions:uninstall',
  'extensions:list-installed',
  'extensions:directory',
] as const satisfies readonly IpcInvokeChannel[]

export type HostUiExtensionInstallChannel = (typeof HOST_UI_REVISION_39_REQUIRED_CHANNELS)[number]
