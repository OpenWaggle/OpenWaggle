import type { PreparationPhase, WorkspacePreparation } from '@shared/types/workspace-preparation'
import { Context, type Effect } from 'effect'
import type { PreparedEnvironment } from '../domain/prepared-environment'
import type { WorkspaceGenerationCheck } from '../domain/workspace-generation'
import type { ActionRunWorkspace } from './action-run-service'

export interface WorkspacePreparationServiceShape {
  readonly prepareBirth: (
    workspace: ActionRunWorkspace,
  ) => Effect.Effect<WorkspacePreparation, Error>
  readonly stopSetup: (
    workspace: ActionRunWorkspace,
    attemptId: string,
  ) => Effect.Effect<WorkspacePreparation, Error>
  /** Stop any active setup attempt in `workspaceId` and wait for its final state to persist. */
  readonly stopActiveSetup: (workspaceId: string) => Effect.Effect<void, Error>
  /** Whether a setup attempt is currently running in `workspaceId`. */
  readonly isSetupRunning: (workspaceId: string) => Effect.Effect<boolean, Error>
  readonly capture: (
    workspace: ActionRunWorkspace,
    profileId?: string,
  ) => Effect.Effect<WorkspacePreparation, Error>
  readonly read: (
    workspace: ActionRunWorkspace,
  ) => Effect.Effect<WorkspacePreparation | null, Error>
  /** Whether the worktree is still the folder its preparation was captured in, and if not, why. */
  readonly inspectWorkspaceGeneration: (
    workspace: ActionRunWorkspace,
  ) => Effect.Effect<WorkspaceGenerationCheck, Error>
  /**
   * For a run that found its worktree `awaiting-birth`: records the folder, as setup dispatch
   * would have, when it is a readable folder created after the birth was prepared and setup has
   * not started; then checks again. Anything else stays `awaiting-birth`.
   */
  readonly completeWorktreeBirth: (
    workspace: ActionRunWorkspace,
  ) => Effect.Effect<WorkspaceGenerationCheck, Error>
  /**
   * Whether a run, not setup dispatch, recorded this worktree's birth and its setup has not yet
   * succeeded or been skipped. Agent runs then gate on setup, as the dispatch would have.
   */
  readonly owesSetupAfterRunBirth: (workspace: ActionRunWorkspace) => Effect.Effect<boolean, Error>
  readonly select: (
    workspace: ActionRunWorkspace,
    profileId: string,
    expectedRevision: number,
  ) => Effect.Effect<WorkspacePreparation, Error>
  readonly adopt: (
    workspace: ActionRunWorkspace,
    expectedRevision: number,
  ) => Effect.Effect<WorkspacePreparation, Error>
  readonly run: (
    workspace: ActionRunWorkspace,
    phase: PreparationPhase,
    expectedRevision?: number,
  ) => Effect.Effect<WorkspacePreparation, Error>
  readonly startSetup: (
    workspace: ActionRunWorkspace,
    expectedRevision: number,
  ) => Effect.Effect<WorkspacePreparation, Error>
  readonly skip: (
    workspace: ActionRunWorkspace,
    phase: PreparationPhase,
    expectedRevision: number,
  ) => Effect.Effect<WorkspacePreparation, Error>
  readonly review: (
    workspace: ActionRunWorkspace,
    definitionId: string,
    enabled: boolean,
    expectedRevision: number,
  ) => Effect.Effect<WorkspacePreparation, Error>
  readonly requireSetup: (
    workspace: ActionRunWorkspace,
    options?: { readonly onOutputTail?: (lines: readonly string[]) => void },
  ) => Effect.Effect<void, Error>
  readonly environment: (workspaceId: string) => Effect.Effect<PreparedEnvironment, Error>
  readonly recoverAfterHostLoss: Effect.Effect<void, Error>
}
export class WorkspacePreparationService extends Context.Service<
  WorkspacePreparationService,
  WorkspacePreparationServiceShape
>()('@openwaggle/WorkspacePreparationService') {}
