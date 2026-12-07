import { broadcastGitWorkingTreeChanged } from './working-tree-change-broadcast'

/*
 * The Session Host owns the one Git status cache (ADR 0079), so this window holds none. Workspace
 * file writes still run here until they move into the Host: after one, every window re-reads the
 * tree. This goes when they move, and the Host then drops its cache entry in process.
 */
export function invalidateGitStatusCache(workingPath: string) {
  broadcastGitWorkingTreeChanged(workingPath)
}
