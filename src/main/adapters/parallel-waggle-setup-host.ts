/**
 * A Parallel Waggle Attempt's Workspace setup on the Session Host (ADR 0100). A new worktree's
 * shared setup waits for the person's check before it runs, and a Run that needs it stops until
 * then. The Attempts are separate worktrees of one project, each with a snapshot of the setup pinned
 * when it was made, so one answer to the setup is not an answer on its siblings' snapshots. Here the
 * answer given on one is taken over by the others, as Workspace setup's own "adopt" does, so the
 * person is asked once for the group.
 */
import type { SessionId } from '@shared/types/brand'
import type { WorkspacePreparation } from '@shared/types/workspace-preparation'
import * as Effect from 'effect/Effect'
import { preparationExecutionKey } from '../domain/project-action-catalog'
import { ActionCatalogService } from '../ports/action-catalog-service'
import type { ActionRunWorkspace } from '../ports/action-run-service'
import type { ParallelWaggleSetupState } from '../ports/parallel-waggle-sessions'
import { SessionWorkspaceResourceRepository } from '../ports/session-workspace-resource-repository'
import { WorkspacePreparationService } from '../ports/workspace-preparation-service'
import { runsSetupOnSend } from './project-actions/preparation-review-commit'

/** The Session's worktree as Workspace setup knows it; null before the worktree exists. */
function setupWorkspace(sessionId: SessionId) {
  return Effect.gen(function* () {
    const bound = yield* (yield* SessionWorkspaceResourceRepository).getBound(sessionId)
    if (bound?.kind !== 'managed-worktree' || bound.pending) return null
    return {
      workspaceId: bound.id,
      projectPath: bound.projectPath,
      workspacePath: bound.workingPath,
      sessionId: String(sessionId),
    } satisfies ActionRunWorkspace
  })
}

/**
 * Takes over the person's answer to a setup definition a sibling worktree was asked about: the
 * project's saved definition is the same command and is no longer waiting for review. The snapshot
 * is adopted, which only replaces what is still waiting, as before a first send.
 */
function takeOverAnswer(workspace: ActionRunWorkspace, state: WorkspacePreparation) {
  return Effect.gen(function* () {
    if (state.setup.status !== 'review-required') return { state, adopted: false } as const
    const waiting = state.snapshot.definitions.filter(
      ({ definition, review }) => definition.phase === 'setup' && review === 'required',
    )
    if (waiting.length === 0) return { state, adopted: false } as const
    const catalog = yield* (yield* ActionCatalogService).read(workspace)
    const answered = waiting.every(({ definition }) =>
      catalog.preparation.some(
        (current) =>
          current.definition.id === definition.id &&
          preparationExecutionKey(current.definition) === preparationExecutionKey(definition) &&
          current.review !== 'required',
      ),
    )
    if (!answered) return { state, adopted: false } as const
    const adopted = yield* (yield* WorkspacePreparationService).adopt(workspace, state.revision)
    return { state: adopted, adopted: true } as const
  })
}

/** Whether a Run in the Session's worktree would stop at its setup, as `requireSetup` decides. */
function holdsRun(state: WorkspacePreparation) {
  const { status } = state.setup
  return !(runsSetupOnSend(state) || status === 'succeeded' || status === 'skipped')
}

/** The Session's setup after it took over a sibling's answer, or null when it has none to run. */
export function settleSessionSetup(sessionId: SessionId) {
  return Effect.gen(function* () {
    const workspace = yield* setupWorkspace(sessionId)
    if (workspace === null) return null
    const state = yield* (yield* WorkspacePreparationService).read(workspace)
    if (state === null) return null
    return (yield* takeOverAnswer(workspace, state)).state
  })
}

/**
 * Reports whether the Session's Workspace setup still holds a Run (`'held'`), just released it
 * after a direct or sibling review answer (`'released'`), or is not holding it (`'clear'`).
 */
export function sessionSetupState(sessionId: SessionId) {
  return Effect.gen(function* () {
    const workspace = yield* setupWorkspace(sessionId)
    if (workspace === null) return 'clear' as const satisfies ParallelWaggleSetupState
    const state = yield* (yield* WorkspacePreparationService).read(workspace)
    if (state === null) return 'clear' as const satisfies ParallelWaggleSetupState
    if (state.setup.status === 'review-required') {
      const { state: settled, adopted } = yield* takeOverAnswer(workspace, state)
      if (holdsRun(settled)) return 'held' as const satisfies ParallelWaggleSetupState
      // Either this worktree was reviewed directly (`runsSetupOnSend` is true while status stays
      // `review-required`) or a sibling's answer was just adopted onto it.
      if (adopted || runsSetupOnSend(settled)) {
        return 'released' as const satisfies ParallelWaggleSetupState
      }
      return 'clear' as const satisfies ParallelWaggleSetupState
    }
    return (holdsRun(state) ? 'held' : 'clear') satisfies ParallelWaggleSetupState
  })
}
