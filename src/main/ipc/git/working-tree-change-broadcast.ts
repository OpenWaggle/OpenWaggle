import { isSameWorkingTree } from '@shared/utils/worktree'
import { broadcastToWindows } from '../../utils/broadcast'

/**
 * Status paths the windows asked for, most recent last. A change to one tree is sent to every
 * window under each path of that tree it may watch, as the status cache did when it lived in this
 * process: a project opened at a subfolder and one opened at its root are the same tree.
 */
const KNOWN_STATUS_PATH_LIMIT = 512
const knownStatusPaths = new Set<string>()

/** Remembers a path a window read Git status for. */
export function rememberGitStatusPath(workingPath: unknown) {
  if (typeof workingPath !== 'string' || workingPath.length === 0) return
  knownStatusPaths.delete(workingPath)
  knownStatusPaths.add(workingPath)
  if (knownStatusPaths.size <= KNOWN_STATUS_PATH_LIMIT) return
  const oldest = knownStatusPaths.values().next()
  if (!oldest.done) knownStatusPaths.delete(oldest.value)
}

/**
 * Tells every window that the Session Host changed `workingPath`'s tree (ADR 0079). The Host owns
 * the Git caches and has no windows, so the desktop app sends `git:working-tree-changed` after a
 * mutation it relayed, for that path and every known status path of the same tree.
 */
export function broadcastGitWorkingTreeChanged(workingPath: unknown) {
  if (typeof workingPath !== 'string' || workingPath.length === 0) return
  const affected = new Set<string>([workingPath])
  for (const knownPath of knownStatusPaths) {
    if (isSameWorkingTree(knownPath, workingPath)) affected.add(knownPath)
  }
  for (const path of affected) broadcastToWindows('git:working-tree-changed', { workingPath: path })
}

/** `broadcastGitWorkingTreeChanged` after a mutation that answered `{ ok: true }`. */
export function broadcastGitWorkingTreeChangedOnSuccess(result: unknown, workingPath: unknown) {
  const succeeded =
    typeof result === 'object' && result !== null && 'ok' in result && result.ok === true
  if (succeeded) broadcastGitWorkingTreeChanged(workingPath)
}
