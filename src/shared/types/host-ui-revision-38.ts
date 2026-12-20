import type { IpcInvokeChannel } from './ipc'

/**
 * Revision 38 (#634): the worktrees Session deletion recovery kept because their project folder no
 * longer exists, which a window claims, names, then acknowledges. Revision 37 shipped in beta.56
 * without them, so a revision-37 Host would refuse them as unknown.
 */
const HOST_UI_REVISION_38_KEPT_WORKTREE_CHANNELS = [
  'sessions:claim-kept-worktree-notices',
  'sessions:acknowledge-kept-worktree-notices',
] as const satisfies readonly IpcInvokeChannel[]
/**
 * The Session Summary's Usage section ships with revision 38 too, added before 38 shipped (#511,
 * ADR 0091): how much of a provider's usage allowance is used, read by the Session Host with the
 * provider's stored credential, which never leaves it.
 */
const HOST_UI_REVISION_38_PROVIDER_USAGE_CHANNELS = [
  'providers:get-usage',
] as const satisfies readonly IpcInvokeChannel[]
/**
 * Restart now on an update stops active Runs as the app's update, not as the person, so their
 * transcripts say what stopped them (#667). Added before 38 shipped.
 */
const HOST_UI_REVISION_38_UPDATE_INTERRUPT_CHANNELS = [
  'agent:interrupt-runs-for-update',
] as const satisfies readonly IpcInvokeChannel[]
export const HOST_UI_REVISION_38_REQUIRED_CHANNELS = [
  ...HOST_UI_REVISION_38_KEPT_WORKTREE_CHANNELS,
  ...HOST_UI_REVISION_38_PROVIDER_USAGE_CHANNELS,
  ...HOST_UI_REVISION_38_UPDATE_INTERRUPT_CHANNELS,
] as const satisfies readonly IpcInvokeChannel[]
