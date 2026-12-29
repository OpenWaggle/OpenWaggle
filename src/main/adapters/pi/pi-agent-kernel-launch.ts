import { isChatSession } from '@shared/domain/chat-session'
import type {
  WorktreeLaunchEnvironment,
  WorktreeLaunchProgress,
} from '@shared/types/background-run'
import * as Effect from 'effect/Effect'
import { createLogger } from '../../logger'
import type { AgentKernelRunInput } from '../../ports/agent-kernel-service'
import type { InlineVisualizationServiceShape } from '../../ports/inline-visualization-service'
import type { SessionTitleGeneratorShape } from '../../ports/session-title-generator'
import type { WorkspacePreparationServiceShape } from '../../ports/workspace-preparation-service'
import type { SettingsServiceShape } from '../../services/settings-service'
import { prepareSessionEvidenceDirectory } from '../../utils/session-evidence-directory'
import { prepareSessionScratchDirectory } from '../../utils/session-scratch-directory'
import type { McpConnectionPool } from '../mcp/pool/mcp-connection-pool-api'
import { refreshFirstRunBranch } from './agent-kernel/session-branch-freshness'
import { requireSessionProjectPath } from './agent-kernel/session-manager'
import type { OpenWaggleDocsToolServices } from './openwaggle-docs-tool-extension'
import { prepareMcpExtensions, withLegacyMcpServerNames } from './pi-agent-kernel-mcp'
import { prepareActionWorkspace } from './prepare-action-workspace'
import type { ProjectActionToolServices } from './project-actions-tool-extension'

const logger = createLogger('pi-agent-kernel')

/**
 * Reports what a run does before Pi starts, so a first send is never silent.
 *
 * Steps are reported for a Session's first run, and for any later run that had to prepare its
 * worktree. An ordinary later turn reports nothing: its transcript already shows the run, and a
 * launch card on every turn flashed the transcript and the sidebar status.
 */
export function createWorktreeLaunchReporter(input: AgentKernelRunInput) {
  let didReport = false
  // The Workspace kind, sent as `environment`: the wire key keeps its pre-ADR 0080 name.
  const environment: WorktreeLaunchEnvironment =
    input.session.workspaceKind === 'worktree' ? 'worktree' : 'local'
  let closed = false
  const onWorktreeLaunch = input.onWorktreeLaunch
    ? (progress: WorktreeLaunchProgress) => {
        // Once the pre-Pi phase is over, a late report could only revive a finished launch.
        if (closed) return
        didReport = true
        input.onWorktreeLaunch?.({ ...progress, environment: progress.environment ?? environment })
      }
    : undefined
  return {
    runInput: onWorktreeLaunch ? { ...input, onWorktreeLaunch } : input,
    report: onWorktreeLaunch,
    close() {
      closed = true
    },
    reportTaskStarting(executionPath: string) {
      if (!didReport) return
      onWorktreeLaunch?.({
        stage: 'starting-task',
        details: [
          environment === 'worktree'
            ? 'Starting the task in the new worktree'
            : 'Starting the task',
        ],
        ...(environment === 'worktree' ? { worktreePath: executionPath } : {}),
      })
      closed = true
    },
  }
}

export function prepareVisualizationDirectory(
  service: InlineVisualizationServiceShape,
  sessionId: AgentKernelRunInput['session']['id'],
) {
  return service.prepareSession(sessionId).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        logger.warn('Failed to prepare the session visualization directory', {
          sessionId,
          error: error.message,
        })
        return undefined
      }),
    ),
  )
}

/**
 * A missing scratch directory must not block the turn: tools then keep the Host's temp directory,
 * which is the behaviour before per-Session scratch directories existed.
 */
export function prepareScratchDirectory(sessionId: AgentKernelRunInput['session']['id']) {
  return Effect.tryPromise(async () => {
    const directory = await prepareSessionScratchDirectory(sessionId)
    // Best effort: without it the agent can still write evidence to its scratch directory.
    await prepareSessionEvidenceDirectory(directory).catch((error: unknown) => {
      logger.warn('Failed to prepare the session evidence directory', {
        sessionId,
        error: String(error),
      })
    })
    return directory
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        logger.warn('Failed to prepare the session scratch directory', {
          sessionId,
          error: String(error.cause),
        })
        return undefined
      }),
    ),
  )
}

function toKernelError(error: unknown) {
  return error instanceof Error ? error : new Error(String(error))
}

/**
 * Prepares the Run's workspace and per-turn resources (visualization, scratch, MCP, docs).
 * For worktree project Sessions, workspace birth overlaps concurrently with MCP/scratch/docs setup.
 */
export function prepareTurnResources(
  originalInput: AgentKernelRunInput,
  launchReporter: ReturnType<typeof createWorktreeLaunchReporter>,
  dependencies: {
    readonly preparation: WorkspacePreparationServiceShape
    readonly projectActions: ProjectActionToolServices
    readonly inlineVisualization: InlineVisualizationServiceShape
    readonly docs: OpenWaggleDocsToolServices
    readonly mcpPool: McpConnectionPool
    readonly settings?: SettingsServiceShape
    readonly titleGenerator?: SessionTitleGeneratorShape
  },
) {
  const workspaceDeps = {
    workspaces: dependencies.projectActions.workspaces,
    preparation: dependencies.preparation,
    ...(dependencies.settings ? { settings: dependencies.settings } : {}),
    ...(dependencies.titleGenerator ? { titleGenerator: dependencies.titleGenerator } : {}),
  }
  const prepareMcpForProject = (projectPath: string) =>
    withLegacyMcpServerNames(originalInput, projectPath).pipe(
      Effect.flatMap((resolvedInput) =>
        prepareMcpExtensions(resolvedInput, projectPath, dependencies.mcpPool).pipe(
          Effect.map((extensionFactories) => ({ input: resolvedInput, extensionFactories })),
        ),
      ),
    )

  if (!isChatSession(originalInput.session) && originalInput.session.workspaceKind === 'worktree') {
    return Effect.gen(function* () {
      const knownProjectPath = yield* Effect.try({
        try: () => requireSessionProjectPath(originalInput.session),
        catch: toKernelError,
      })
      const [workspace, visualizationDirectory, scratchDirectory, mcp, docsBundlePath] =
        yield* Effect.all(
          [
            prepareActionWorkspace(launchReporter.runInput, workspaceDeps),
            prepareVisualizationDirectory(
              dependencies.inlineVisualization,
              originalInput.session.id,
            ),
            prepareScratchDirectory(originalInput.session.id),
            prepareMcpForProject(knownProjectPath),
            dependencies.docs.availableBundlePath(),
          ],
          { concurrency: 'unbounded' },
        ).pipe(Effect.onError(() => Effect.sync(() => launchReporter.close())))
      return {
        ...workspace,
        input: mcp.input,
        visualizationDirectory,
        scratchDirectory,
        extensionFactories: mcp.extensionFactories,
        docsBundlePath,
      }
    })
  }

  return Effect.gen(function* () {
    const workspace = yield* prepareActionWorkspace(launchReporter.runInput, workspaceDeps)
    const input = yield* withLegacyMcpServerNames(originalInput, workspace.projectPath)
    const [, visualizationDirectory, scratchDirectory, extensionFactories, docsBundlePath] =
      yield* Effect.all(
        [
          refreshFirstRunBranch(input, workspace.executionPath, launchReporter.report),
          prepareVisualizationDirectory(dependencies.inlineVisualization, input.session.id),
          prepareScratchDirectory(input.session.id),
          prepareMcpExtensions(input, workspace.projectPath, dependencies.mcpPool),
          dependencies.docs.availableBundlePath(),
        ],
        { concurrency: 'unbounded' },
      ).pipe(Effect.onError(() => Effect.sync(() => launchReporter.close())))
    return {
      ...workspace,
      input,
      visualizationDirectory,
      scratchDirectory,
      extensionFactories,
      docsBundlePath,
    }
  })
}
