import type { IpcInvokeChannel } from './ipc'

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
