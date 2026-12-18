import type { IpcInvokeChannel } from './ipc'

/**
 * Revision 38 (#634): the worktrees Session deletion recovery kept because their project folder no
 * longer exists, which a window claims, names, then acknowledges. Revision 37 shipped in beta.56
 * without them, so a revision-37 Host would refuse them as unknown.
 */
export const HOST_UI_REVISION_38_REQUIRED_CHANNELS = [
  'sessions:claim-kept-worktree-notices',
  'sessions:acknowledge-kept-worktree-notices',
] as const satisfies readonly IpcInvokeChannel[]
