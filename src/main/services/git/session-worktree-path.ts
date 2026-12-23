import { platformPath } from '../../platform/platform-services'
import { homeDirectory } from '../../adapters/platform/platform-info'

/** The folder every OpenWaggle-managed worktree is created under. */
export function managedWorktreeRoot(home = homeDirectory()) {
  return platformPath().join(home, '.openwaggle', 'worktrees')
}

/** Stable managed-worktree path keyed by Workspace identity, not by one member Session. */
export function resolveWorkspaceWorktreePath(primaryPath: string, workspaceId: string) {
  const repoName = platformPath().basename(primaryPath.replace(/\/+$/, '')) || 'repo'
  return platformPath().join(managedWorktreeRoot(), repoName, workspaceId)
}
