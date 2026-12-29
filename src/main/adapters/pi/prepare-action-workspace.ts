import { isChatSession } from '@shared/domain/chat-session'
import type { WorktreeLaunchProgress } from '@shared/types/background-run'
import type { WorkspacePreparation } from '@shared/types/workspace-preparation'
import * as Effect from 'effect/Effect'
import { generateSemanticWorktreeBranch } from '../../application/worktree-branch-naming-service'
import type { PreparedEnvironment } from '../../domain/prepared-environment'
import type { ActionRunWorkspace } from '../../ports/action-run-service'
import type { AgentKernelRunInput } from '../../ports/agent-kernel-service'
import {
  SessionTitleGenerator,
  type SessionTitleGeneratorShape,
} from '../../ports/session-title-generator'
import type { SessionWorkspaceResourceRepositoryShape } from '../../ports/session-workspace-resource-repository'
import type { WorkspacePreparationServiceShape } from '../../ports/workspace-preparation-service'
import { SettingsService, type SettingsServiceShape } from '../../services/settings-service'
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
const SETUP_BACKGROUND_STARTED: WorktreeLaunchProgress = {
  stage: 'running-setup',
  label: 'Starting project setup in background',
  details: ['Started project setup in the background'],
}
const SETUP_BACKGROUND_FINISHED: WorktreeLaunchProgress = {
  stage: 'running-setup',
  label: 'Project setup running in background',
  completesStep: true,
  details: [],
}

/** Enabled setup definition in the captured snapshot for this workspace profile, if any. */
function findEnabledSetupEntry(preparation: WorkspacePreparation | null) {
  if (!preparation) return null
  return (
    preparation.snapshot.definitions.find(
      (entry) =>
        entry.definition.phase === 'setup' &&
        entry.definition.profileId === preparation.snapshot.profile.id &&
        entry.review === 'enabled',
    ) ?? null
  )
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

function buildBranchNamingContext(input: {
  readonly run: AgentKernelRunInput
  readonly projectPath: string
  readonly settingsService: SettingsServiceShape | null
  readonly titleGenerator: SessionTitleGeneratorShape | null
}) {
  return Effect.gen(function* () {
    const { run, projectPath, settingsService, titleGenerator } = input
    const namingSettings =
      settingsService && run.session.workspaceKind === 'worktree' && !run.session.worktreePath
        ? yield* settingsService.get().pipe(Effect.orElseSucceed(() => null))
        : null
    const abortController = new AbortController()
    const onInputAbort = () => abortController.abort()
    if (run.signal.aborted) abortController.abort()
    else run.signal.addEventListener('abort', onInputAbort, { once: true })
    const cleanup = () => {
      abortController.abort()
      run.signal.removeEventListener('abort', onInputAbort)
    }
    const branchNaming =
      namingSettings && settingsService
        ? {
            mode: namingSettings.worktreeBranchNamingMode,
            prefix: namingSettings.worktreeBranchPrefix,
            promptText: run.payload.text,
            resolveSemanticBranch: () => {
              if (!titleGenerator || abortController.signal.aborted) return Promise.resolve(null)
              return Effect.runPromise(
                generateSemanticWorktreeBranch({
                  projectPath,
                  sessionModel: run.model,
                  promptText: run.payload.text,
                }).pipe(
                  Effect.provideService(SettingsService, settingsService),
                  Effect.provideService(SessionTitleGenerator, titleGenerator),
                ),
                { signal: abortController.signal },
              )
            },
          }
        : undefined
    return { branchNaming, cleanup }
  })
}

function runSetupForWorkspace(
  input: AgentKernelRunInput,
  preparationService: WorkspacePreparationServiceShape,
  workspace: ActionRunWorkspace,
) {
  return Effect.gen(function* () {
    const preparation = yield* preparationService.read(workspace)
    const enabledSetup = findEnabledSetupEntry(preparation)
    if (preparation && enabledSetup?.definition.runInBackground === true) {
      if (runsSetupOnSend(preparation)) {
        input.onWorktreeLaunch?.(SETUP_BACKGROUND_STARTED)
        yield* preparationService.startSetup(workspace, preparation.revision)
        input.onWorktreeLaunch?.(SETUP_BACKGROUND_FINISHED)
        return
      }
      if (preparation.setup.status === 'running') {
        input.onWorktreeLaunch?.(SETUP_BACKGROUND_STARTED)
        input.onWorktreeLaunch?.(SETUP_BACKGROUND_FINISHED)
        return
      }
    }
    const reportsSetup = runsSetupAction(preparation)
    if (reportsSetup) input.onWorktreeLaunch?.(SETUP_STARTED)
    yield* preparationService.requireSetup(workspace, {
      onOutputTail: (lines) =>
        input.onWorktreeLaunch?.({
          stage: 'running-setup',
          details: [],
          setupOutputTail: lines,
        }),
    })
    if (reportsSetup) input.onWorktreeLaunch?.(SETUP_FINISHED)
  })
}

export function prepareActionWorkspace(
  input: AgentKernelRunInput,
  services: {
    readonly workspaces: Pick<SessionWorkspaceResourceRepositoryShape, 'getBound'>
    readonly preparation: WorkspacePreparationServiceShape
    readonly settings?: SettingsServiceShape
    readonly titleGenerator?: SessionTitleGeneratorShape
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
      runSetupForWorkspace(input, services.preparation, workspace)
    const settingsServiceOption = yield* Effect.serviceOption(SettingsService)
    const titleGeneratorOption = yield* Effect.serviceOption(SessionTitleGenerator)
    const { branchNaming, cleanup: cleanupBranchNaming } = yield* buildBranchNamingContext({
      run: input,
      projectPath,
      settingsService:
        services.settings ??
        (settingsServiceOption._tag === 'Some' ? settingsServiceOption.value : null),
      titleGenerator:
        services.titleGenerator ??
        (titleGeneratorOption._tag === 'Some' ? titleGeneratorOption.value : null),
    })
    const executionPath = yield* Effect.tryPromise({
      try: async () => {
        try {
          return await ensureSessionWorktreeProjectPath(input.session, {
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
          })
        } finally {
          cleanupBranchNaming()
        }
      },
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
