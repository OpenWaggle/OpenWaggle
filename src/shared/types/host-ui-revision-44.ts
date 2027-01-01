import type { IpcInvokeChannel } from './ipc'

/**
 * Revision 44 adds the unified review diff's Host reads and writes: the combined branch +
 * working-tree diff (`git:all-diff`) and per-file / per-section Stage, Unstage and Revert of the
 * working tree (`git:working-tree:mutate`). Revision 43 shipped in v1.0.0-beta.61 without them, so a
 * revision-43 Host has neither channel.
 */
export const HOST_UI_REVISION_44_GIT_REVIEW_CHANNELS = [
  'git:all-diff',
  'git:working-tree:mutate',
] as const satisfies readonly IpcInvokeChannel[]

export const HOST_UI_REVISION_44_READ_ONLY_CHANNELS = [
  'git:all-diff',
] as const satisfies readonly (typeof HOST_UI_REVISION_44_GIT_REVIEW_CHANNELS)[number][]

export const HOST_UI_REVISION_44_REQUIRED_CHANNELS = [
  ...HOST_UI_REVISION_44_GIT_REVIEW_CHANNELS,
] as const satisfies readonly IpcInvokeChannel[]
