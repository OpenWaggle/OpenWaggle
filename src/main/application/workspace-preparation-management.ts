import { match } from '@diegogbrisa/ts-match'
import { SessionId } from '@shared/types/brand'
import type { PreparationOperation } from '@shared/types/workspace-preparation'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import type { ActionRunWorkspace } from '../ports/action-run-service'
import { ParallelWaggleGroupMaintenance } from '../ports/parallel-waggle-group-maintenance'
import { WorkspacePreparationService } from '../ports/workspace-preparation-service'

/** Operations that can unblock a Parallel Waggle Attempt waiting on Workspace setup (ADR 0100). */
function mayReleaseSetupHold(operation: PreparationOperation) {
  return (
    operation.type === 'review-snapshot' ||
    operation.type === 'skip-preparation' ||
    operation.type === 'adopt-preparation'
  )
}

export function manageWorkspacePreparation(
  workspace: ActionRunWorkspace,
  operation: PreparationOperation,
) {
  return Effect.gen(function* () {
    const service = yield* WorkspacePreparationService
    const preparation = yield* match(operation)
      .with({ type: 'preparation' }, () => service.read(workspace))
      .with({ type: 'stop-setup' }, ({ attemptId }) => service.stopSetup(workspace, attemptId))
      .with({ type: 'select-preparation' }, ({ profileId, expectedRevision }) =>
        service.select(workspace, profileId, expectedRevision),
      )
      .with({ type: 'adopt-preparation' }, ({ expectedRevision }) =>
        service.adopt(workspace, expectedRevision),
      )
      .with({ type: 'review-snapshot' }, ({ definitionId, enabled, expectedRevision }) =>
        service.review(workspace, definitionId, enabled, expectedRevision),
      )
      .with({ type: 'skip-preparation' }, ({ phase, expectedRevision }) =>
        service.skip(workspace, phase, expectedRevision),
      )
      .with({ type: 'run-preparation' }, ({ phase, expectedRevision }) =>
        phase === 'cleanup'
          ? Effect.fail(new Error('Cleanup runs when the managed worktree is removed.'))
          : service.startSetup(workspace, expectedRevision),
      )
      .exhaustive()
    if (workspace.sessionId !== undefined && mayReleaseSetupHold(operation)) {
      const maintenance = yield* Effect.serviceOption(ParallelWaggleGroupMaintenance)
      if (Option.isSome(maintenance)) {
        yield* maintenance.value
          .sessionChanged(SessionId(workspace.sessionId))
          .pipe(Effect.catchCause(() => Effect.void))
      }
    }
    return { type: 'preparation', preparation } as const
  })
}
