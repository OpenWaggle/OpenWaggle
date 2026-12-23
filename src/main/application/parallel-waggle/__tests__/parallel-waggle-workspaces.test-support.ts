/** The Git double of the Parallel Waggle group service: diffs, snapshots and worktree removal by `world`. */
import * as Effect from 'effect/Effect'
import type { ParallelWaggleWorkspacesShape } from '../../../ports/parallel-waggle-workspaces'
import type { World } from './parallel-waggle.test-support'

const NONE = { additions: 0, deletions: 0, files: 0 }

export function makeWorkspaces(world: World) {
  const shape: ParallelWaggleWorkspacesShape = {
    resolveBase: () => Effect.succeed(world.base),
    diffStats: ({ workingPath }) =>
      Effect.succeed(world.diffs.get(workingPath) ?? (world.diffs.has(workingPath) ? null : NONE)),
    snapshot: ({ workingPath, sessionId }) =>
      Effect.sync(() => {
        world.snapshots.push({ workingPath, sessionId })
        const changed = (world.diffs.get(workingPath)?.files ?? 0) > 0
        return {
          ref: `refs/openwaggle/turn-checkpoints/${sessionId}/parallel-waggle-snapshot`,
          commit: `snap-${sessionId}`,
          hasChanges: changed,
        }
      }),
    readDiff: ({ maxChars }) =>
      Effect.succeed(
        world.diffText.length > maxChars
          ? { status: 'too-large' as const }
          : { status: 'read' as const, text: world.diffText },
      ),
    removeWorktree: ({ worktreePath, force }) =>
      Effect.sync(() => {
        if (world.removalRefusal !== null) {
          return { removed: false, reason: world.removalRefusal } as const
        }
        world.removed.push({ worktreePath, force })
        return { removed: true } as const
      }),
  }
  return shape
}
