import type { WorkspaceFilesChangedEvent } from '../types/workspace-files'

/** The most changed paths one change event names; past it the event says `overflow`. */
export const WORKSPACE_FILES_CHANGED_PATH_LIMIT = 1_000

/**
 * One event for two batches of changes under one folder: every path either named, and
 * `overflow` once that is more than one event names or either batch overflowed, when the window
 * reads the listing again. The Session Host merges batches this way while a frame waits for the
 * connection's credit, so a window that reads slowly gets the latest state, not a queue.
 */
export function mergeWorkspaceFilesChanged(
  earlier: WorkspaceFilesChangedEvent,
  later: WorkspaceFilesChangedEvent,
) {
  const paths = [...new Set([...earlier.paths, ...later.paths])]
  const overflow =
    earlier.overflow || later.overflow || paths.length > WORKSPACE_FILES_CHANGED_PATH_LIMIT
  return {
    workingPath: later.workingPath,
    paths: paths.slice(0, WORKSPACE_FILES_CHANGED_PATH_LIMIT),
    overflow,
  } satisfies WorkspaceFilesChangedEvent
}
