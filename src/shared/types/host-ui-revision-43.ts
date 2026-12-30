import type { IpcInvokeChannel } from './ipc'

/**
 * Revision 43 adds repository cloning from OpenWaggle (issue #702 story 69): inspecting a clone
 * destination, cloning a repository with live progress and cancellation, adding the folder as a
 * project, and continuing straight into "Work on this". Revision 42 lacked this channel, the
 * `lastCloneParentDirectory` setting key, and the desktop-only `repository-clone-progress`
 * sessionless event.
 */
export const HOST_UI_REVISION_43_REPOSITORY_CLONE_CHANNELS = [
  'change-requests:repository-clone',
] as const satisfies readonly IpcInvokeChannel[]

export type HostUiRepositoryCloneChannel =
  (typeof HOST_UI_REVISION_43_REPOSITORY_CLONE_CHANNELS)[number]

/**
 * Revision 43 also adds combined branch + working-tree diff reads (`git:all-diff`) and per-file /
 * per-hunk working-tree staging, unstaging, and revert (`git:working-tree:mutate`), added before
 * revision 43 shipped.
 */
export const HOST_UI_REVISION_43_GIT_DIFF_CHANNELS = [
  'git:all-diff',
  'git:working-tree:mutate',
] as const satisfies readonly IpcInvokeChannel[]

export const HOST_UI_REVISION_43_GIT_READ_ONLY_CHANNELS = [
  'git:all-diff',
] as const satisfies readonly (typeof HOST_UI_REVISION_43_GIT_DIFF_CHANNELS)[number][]

export const HOST_UI_REVISION_43_REQUIRED_CHANNELS = [
  ...HOST_UI_REVISION_43_REPOSITORY_CLONE_CHANNELS,
  ...HOST_UI_REVISION_43_GIT_DIFF_CHANNELS,
] as const satisfies readonly IpcInvokeChannel[]
