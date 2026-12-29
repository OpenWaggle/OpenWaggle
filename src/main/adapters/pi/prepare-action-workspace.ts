import { isChatSession } from '@shared/domain/chat-session'
import type { WorktreeLaunchProgress } from '@shared/types/background-run'
import type { WorkspacePreparation } from '@shared/types/workspace-preparation'
import * as Effect from 'effect/Effect'
import { generateSemanticWorktreeBranch } from '../../application/worktree-branch-naming-service'
import type { PreparedEnvironment } from '../../domain/prepared-environment'
import type { ActionRunWorkspace } from '../../ports/action-run-service'
import type { AgentKernelRunInput } from '../../ports/agent-kernel-service'
import type { SessionWorkspaceResourceRepositoryShape } from '../../ports/session-workspace-resource-repository'
import type { WorkspacePreparationServiceShape } from '../../ports/workspace-preparation-service'
import { SettingsService } from '../../services/settings-service'
import { readPreparedWorkspaceEnvironment } from '../project-actions/action-workspace-environment'
import { runsSetupOnSend } from '../project-actions/preparation-review-commit'
import {
  requireSessionProjectPath,
  resolveSessionWorkingPath,
} from './agent-kernel/session-manager'
import { ensureSessionWorktreeProjectPath } from './agent-kernel/session-worktree-birth'

const SETUP_STARTED: WorktreeLaunchProgress = {
  stage: 'running-setup',
  label: 'Running project setup',
  details: ['Running the project Setup action in the new worktree'],
}
const SETUP_FINISHED: WorktreeLaunchProgress = {
  stage: 'running-setup',
  completesStep: true,
  details: [],
}

/** Only a Setup action that will actually run is worth a launch step; an empty profile is instant. */
function runsSetupAction(preparation: WorkspacePreparation | null) {
  if (!preparation || !runsSetupOnSend(preparation)) return false
  return preparation.snapshot.definitions.some(
    (entry) =>
      entry.definition.phase === 'setup' &&
      entry.definition.profileId === preparation.snapshot.profile.id &&
      entry.review !== 'disabled',
  )
}

function asRunError(error: unknown) {
  return error instanceof Error ? error : new Error(String(error))
}

function failRunOnThrow<A>(evaluate: () => A) {
  return Effect.try({ try: evaluate, catch: asRunError })
}

export function prepareActionWorkspace(
  input: AgentKernelRunInput,
  services: {
    readonly workspaces: Pick<SessionWorkspaceResourceRepositoryShape, 'getBound'>
    readonly preparation: WorkspacePreparationServiceShape
  },
) {
  return Effect.gen(function* () {
    // A Chat runs in its own folder (ADR 0076): no worktree to birth, no project setup to gate on.
    if (isChatSession(input.session)) {
      const chatFolder = yield* Effect.tryPromise({
        try: () => resolveSessionWorkingPath(input.session),
        catch: asRunError,
      })
      const preparedEnvironment: PreparedEnvironment = {}
      return { projectPath: chatFolder, executionPath: chatFolder, preparedEnvironment }
    }
    // A failure, not a throw: a defect here ended Run coordination and drained the Session Host.
    const projectPath = yield* failRunOnThrow(() => requireSessionProjectPath(input.session))
    const resolveWorkspace = () =>
      services.workspaces.getBound(input.session.id).pipe(
        Effect.flatMap((workspace) =>
          workspace
            ? Effect.succeed({
                workspaceId: workspace.id,
                projectPath: workspace.projectPath,
                workspacePath: workspace.pending ? workspace.projectPath : workspace.workingPath,
                sessionId: String(input.session.id),
              } satisfies ActionRunWorkspace)
            : Effect.fail(new Error('This Session no longer has a Workspace binding.')),
        ),
      )
    const requireSetup = (workspace: ActionRunWorkspace) =>
      Effect.gen(function* () {
        const reportsSetup = runsSetupAction(yield* services.preparation.read(workspace))
        if (reportsSetup) input.onWorktreeLaunch?.(SETUP_STARTED)
        yield* services.preparation.requireSetup(workspace)
        if (reportsSetup) input.onWorktreeLaunch?.(SETUP_FINISHED)
      })
    const settingsServiceOption = yield* Effect.serviceOption(SettingsService)
    const namingSettings =
      settingsServiceOption._tag === 'Some'
        ? yield* settingsServiceOption.value.get().pipe(Effect.orElseSucceed(() => null))
        : null
    const runtimeServices = yield* Effect.context()
    const branchNaming =
      namingSettings && !input.session.worktreePath
        ? {
            mode: namingSettings.worktreeBranchNamingMode,
            prefix: namingSettings.worktreeBranchPrefix,
            promptText: input.payload.text,
            resolveSemanticBranch: () =>
              Effect.runPromise(
                generateSemanticWorktreeBranch({
                  projectPath,
                  sessionModel: input.model,
                  promptText: input.payload.text,
                }).pipe(Effect.provideContext(runtimeServices)),
              ),
          }
        : undefined
    const executionPath = yield* Effect.tryPromise({
      try: () =>
        ensureSessionWorktreeProjectPath(input.session, {
          ...(input.onWorktreeLaunch ? { onProgress: input.onWorktreeLaunch } : {}),
          ...(branchNaming ? { branchNaming } : {}),
          onBeforeWorktreeCreate: () =>
            Effect.runPromise(
              resolveWorkspace().pipe(
                Effect.flatMap((workspace) => services.preparation.prepareBirth(workspace)),
                Effect.asVoid,
              ),
            ),
          onSetupPending: ({ worktreePath, resumingClaim }) =>
            Effect.runPromise(
              Effect.gen(function* () {
                const workspace = { ...(yield* resolveWorkspace()), workspacePath: worktreePath }
                const existing = yield* services.preparation.read(workspace)
                yield* services.preparation.capture(workspace)
                if (resumingClaim && !existing) {
                  return yield* Effect.fail(
                    new Error(
                      'A previous setup dispatch has no confirmed result. Review Workspace setup in Project Actions or Session Summary and explicitly run setup or continue.',
                    ),
                  )
                }
                yield* requireSetup(workspace)
              }),
            ),
          signal: input.signal,
        }),
      catch: (error) => (error instanceof Error ? error : new Error(String(error))),
    })
    const workspace = { ...(yield* resolveWorkspace()), workspacePath: executionPath }
    const preparedEnvironment = yield* Effect.tryPromise({
      try: () =>
        readPreparedWorkspaceEnvironment(services.preparation, workspace, {
          // A birth a run recorded never went through setup dispatch, possibly not this
          // Session's: every agent run gates on its setup until it succeeds or is skipped.
          beforeEnvironment: () =>
            Effect.runPromise(
              services.preparation
                .owesSetupAfterRunBirth(workspace)
                .pipe(Effect.flatMap((owed) => (owed ? requireSetup(workspace) : Effect.void))),
            ),
        }),
      catch: (error) => (error instanceof Error ? error : new Error(String(error))),
    })
    return { projectPath, executionPath, preparedEnvironment }
  })
}
