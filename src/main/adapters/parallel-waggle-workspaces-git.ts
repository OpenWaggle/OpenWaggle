/**
 * ParallelWaggleWorkspaces on the Host's Git (ADR 0100): the base commit, diff stats, snapshots
 * under hidden refs and the diffs from `git/parallel-waggle-git.ts`, and worktree removal through
 * the same operation Settings > Worktrees uses, so it checks every blocker (ADR 0060).
 */
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { runHostEffect } from '../application/host-effect-runner'
import { removeHostUiWorktree } from '../application/host-ui-worktree-operation'
import { describeError } from '../utils/describe-error'
import {
  ParallelWaggleWorkspaces,
  type ParallelWaggleWorkspacesShape,
} from '../ports/parallel-waggle-workspaces'
import {
  parallelWaggleDiffStats,
  readParallelWaggleDiff,
  resolveParallelWaggleBase,
  snapshotParallelWaggleWorkspace,
} from './git/parallel-waggle-git'
import { snapshotRemovalBlocker } from './git/parallel-waggle-removal-guard'

/** A git read that throws is a folder the Host cannot measure now. */
function measured<A>(read: () => Promise<A | null>) {
  return Effect.tryPromise(read).pipe(Effect.catch(() => Effect.succeed(null)))
}

function removeWorktree(input: {
  readonly projectPath: string
  readonly worktreePath: string
  readonly force: boolean
}) {
  return Effect.promise((signal) =>
    runHostEffect(
      removeHostUiWorktree(input.projectPath, {
        path: input.worktreePath,
        ...(input.force ? { force: true } : {}),
      }),
      { signal },
    ),
  ).pipe(Effect.flatMap((exit) => exit))
}

/** A removal that forces Git past what it holds first checks what the snapshot did not keep. */
function guardedRemoval(input: Parameters<typeof removeWorktree>[0]) {
  return Effect.gen(function* () {
    if (input.force) {
      const blocker = yield* Effect.promise(() => snapshotRemovalBlocker(input.worktreePath))
      if (blocker !== null) return { ok: false, message: blocker } as const
    }
    return yield* removeWorktree(input)
  })
}

const shape: ParallelWaggleWorkspacesShape = {
  resolveBase: (projectPath) => measured(() => resolveParallelWaggleBase(projectPath)),
  diffStats: (input) => measured(() => parallelWaggleDiffStats(input)),
  snapshot: (input) => measured(() => snapshotParallelWaggleWorkspace(input)),
  readDiff: (input) => measured(() => readParallelWaggleDiff(input)),
  removeWorktree: (input) =>
    guardedRemoval(input).pipe(
      Effect.map((result) => {
        return result.ok
          ? ({ removed: true } as const)
          : ({ removed: false, reason: result.message } as const)
      }),
      Effect.catch((error: unknown) =>
        Effect.succeed({ removed: false, reason: describeError(error) } as const),
      ),
    ),
}

export const GitParallelWaggleWorkspacesLive: Layer.Layer<ParallelWaggleWorkspaces> = Layer.succeed(
  ParallelWaggleWorkspaces,
  ParallelWaggleWorkspaces.of(shape),
)
