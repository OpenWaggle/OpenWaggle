import { Type } from 'typebox'
import { sessionsToolProjectPath } from './sessions-tool-catalog-parameters'

/**
 * Session worktrees through the Session Host's own checks (ADR 0053): listing, removing only one
 * Settings > Worktrees finds Safe to remove, and recreating a Session's missing worktree.
 */
export const sessionsToolWorktreeParameters = [
  Type.Object({
    action: Type.Literal('worktrees_list'),
    projectPath: sessionsToolProjectPath,
  }),
  Type.Object({
    action: Type.Literal('worktree_remove'),
    path: Type.String({ minLength: 1, description: 'Absolute path of the worktree to remove.' }),
    projectPath: sessionsToolProjectPath,
  }),
  Type.Object({
    action: Type.Literal('worktree_recreate'),
    sessionId: Type.String(),
  }),
] as const
