import { isChatSession } from '@shared/domain/chat-session'
import * as Effect from 'effect/Effect'
import { resolveEffectiveAuthorizationMode } from '../../application/agent-authorization-mode'
import type { AgentAuthorizationMode } from '@shared/types/agent-authorization'
import { withRetainedScratchDirectory } from '../../application/session-scratch-retention'
import type {
  AgentKernelRunInput,
  AgentKernelWaggleRunOptions,
} from '../../ports/agent-kernel-service'
import type { BrowserPreviewAutomationServiceShape } from '../../ports/browser-preview-automation-service'
import type { InlineVisualizationServiceShape } from '../../ports/inline-visualization-service'
import type { SessionTitleGeneratorShape } from '../../ports/session-title-generator'
import type { TerminalServiceShape } from '../../ports/terminal-service'
import type { SettingsServiceShape } from '../../services/settings-service'
import type { WorkspacePreparationServiceShape } from '../../ports/workspace-preparation-service'
import type { McpConnectionPool } from '../mcp/pool/mcp-connection-pool-api'
import { runPiSession } from './agent-kernel/classic-run'
import type { PiRuntimeExtensionIsolationInput } from './agent-kernel/runtime-extension-isolation'
import { runPiWaggle } from './agent-kernel/waggle-run'
import { createAvailableAgentsPromptExtension } from './available-agents-prompt'
import type { InlineVisualizationCheckShape } from '../../ports/inline-visualization-check'
import { createVisualizePreviewToolExtension } from './visualize-preview-tool-extension'
import { createBrowserPreviewAutomationExtension } from './browser-preview-automation-extension'
import type { BrowserPreviewAuthorizationModeResolver } from './browser-preview-automation-tool-support'
import { movedChatFolderSystemPrompt } from './moved-chat-folder-prompt'
import {
  createOpenWaggleDocsToolExtension,
  type OpenWaggleDocsToolServices,
} from './openwaggle-docs-tool-extension'
import { createWorktreeLaunchReporter, prepareTurnResources } from './pi-agent-kernel-launch'
import type { ProjectActionToolServices } from './project-actions-tool-extension'
import { projectToolExtensionFactories } from './project-tool-extension-factories'
import { createSessionsToolExtension } from './sessions-tool-extension'
import type { SynchronousExtensionFactory } from './synchronous-extension-factory'

export function createBrowserPreviewRuntimeResources(input: {
  readonly enabled: boolean
  readonly sessionId: AgentKernelRunInput['session']['id']
  readonly workingPath: string
  readonly service: BrowserPreviewAutomationServiceShape
  readonly resolveAuthorizationMode: BrowserPreviewAuthorizationModeResolver
}) {
  if (!input.enabled) {
    return { trustedExtensionFactories: [], systemPromptAppendices: [] } as const
  }
  return {
    trustedExtensionFactories: [
      createBrowserPreviewAutomationExtension({
        scope: { sessionId: input.sessionId, workingPath: input.workingPath },
        service: input.service,
        resolveAuthorizationMode: input.resolveAuthorizationMode,
      }),
    ],
    // The preview tools announce themselves with a rule; no appendix on every request (C5).
    systemPromptAppendices: [],
  } as const
}

function toAgentKernelError(error: unknown) {
  return error instanceof Error ? error : new Error(String(error))
}

function hasWaggleRunOptions(
  input: AgentKernelRunInput,
): input is AgentKernelRunInput & { readonly waggle: AgentKernelWaggleRunOptions } {
  return Boolean(input.waggle)
}

/**
 * The Run's `hive` tool. The first-turn prefix budget (scripts/perf/first-turn-prefix) builds its
 * Run with this and `createRunTrustedExtensionFactories` too, so what they add is measured.
 */
export function createRunSessionsExtension(
  input: Pick<
    AgentKernelRunInput,
    | 'runId'
    | 'agentDefinitionToggles'
    | 'sessionCapabilities'
    | 'modelMultiAgentEnabled'
    | 'toolAllowlist'
    | 'mcpServerAllowlist'
    | 'scheduledTask'
  > & {
    readonly session: Pick<AgentKernelRunInput['session'], 'id' | 'projectPath' | 'chatFolderPath'>
  },
  workingDirectory: string,
  projectPath: string,
  scratchDirectory: string | undefined,
) {
  const hive = createSessionsToolExtension({
    sessionId: input.session.id,
    ...(scratchDirectory ? { scratchDirectory } : {}),
    runId: input.runId,
    workingDirectory,
    projectPath,
    ...(isChatSession(input.session) ? { chat: true } : {}),
    ...(input.agentDefinitionToggles
      ? { agentDefinitionToggles: input.agentDefinitionToggles }
      : {}),
    ...(input.sessionCapabilities ? { sessionCapabilities: input.sessionCapabilities } : {}),
    ...(input.modelMultiAgentEnabled !== undefined
      ? { modelMultiAgentEnabled: input.modelMultiAgentEnabled }
      : {}),
    // The kind comes from the Host's Scheduled task run record, never from the prompt.
    ...(input.scheduledTask?.kind === 'heartbeat' ? { heartbeatRun: true } : {}),
  })
  // The project's Agent definitions, listed for a Session that can start one (available_agents).
  const availableAgents = createAvailableAgentsPromptExtension({
    projectPath,
    ...(input.agentDefinitionToggles
      ? { agentDefinitionToggles: input.agentDefinitionToggles }
      : {}),
    ...(input.sessionCapabilities ? { sessionCapabilities: input.sessionCapabilities } : {}),
    ...(input.modelMultiAgentEnabled !== undefined
      ? { modelMultiAgentEnabled: input.modelMultiAgentEnabled }
      : {}),
    ...(input.toolAllowlist ? { toolAllowlist: input.toolAllowlist } : {}),
    ...(input.mcpServerAllowlist ? { mcpServerAllowlist: input.mcpServerAllowlist } : {}),
  })
  return (
    availableAgents
      ? (pi) => {
          hive(pi)
          availableAgents(pi)
        }
      : hive
  ) satisfies SynchronousExtensionFactory
}

/**
 * The Run's trusted first-party tools: browser preview, docs, and in a project Session its project
 * actions, source control and pull requests.
 */
export function createRunTrustedExtensionFactories(input: {
  readonly sessionId: AgentKernelRunInput['session']['id']
  readonly runId: string
  readonly projectPath: string
  /** Whether the Session is a Chat, which works in a Chat folder and has no project. */
  readonly chat: boolean
  readonly browserPreview: ReturnType<typeof createBrowserPreviewRuntimeResources>
  readonly projectActions: ProjectActionToolServices
  readonly docs: OpenWaggleDocsToolServices
  readonly docsBundlePath: string | null
  /** The Host's Visualization check, behind the `visualize_preview` tool. */
  readonly visualizationCheck: InlineVisualizationCheckShape
  /** The Session's access mode now, for a pull request write in a Run with no approver. */
  readonly resolveAuthorizationMode?: () => Promise<AgentAuthorizationMode>
  /** Where a pull request tool saves a result too large for the model. */
  readonly scratchDirectory?: string
}) {
  return [
    ...input.browserPreview.trustedExtensionFactories,
    ...projectToolExtensionFactories(input),
    createOpenWaggleDocsToolExtension({
      services: input.docs,
      projectPath: input.projectPath,
      bundlePath: input.docsBundlePath,
    }),
    createVisualizePreviewToolExtension({
      sessionId: input.sessionId,
      check: input.visualizationCheck,
    }),
  ]
}

export function runPiAgentKernel(
  input: AgentKernelRunInput,
  dependencies: {
    readonly preparation: WorkspacePreparationServiceShape
    readonly projectActions: ProjectActionToolServices
    readonly runtimeExtensionIsolation: PiRuntimeExtensionIsolationInput
    readonly inlineVisualization: InlineVisualizationServiceShape
    readonly terminal: TerminalServiceShape
    readonly browserPreviewAutomation: BrowserPreviewAutomationServiceShape
    readonly enableBrowserPreviewAutomation: boolean
    /** The installed OpenWaggle docs, exposed to the agent as the `openwaggle_docs` tool. */
    readonly docs: OpenWaggleDocsToolServices
    /** The Host's Visualization check, exposed to the agent as the `visualize_preview` tool. */
    readonly visualizationCheck: InlineVisualizationCheckShape
    /** The Host's MCP connection pool, which keeps the Session's servers across Runs. */
    readonly mcpPool: McpConnectionPool
    readonly settings?: SettingsServiceShape
    readonly titleGenerator?: SessionTitleGeneratorShape
  },
) {
  // A Session's MCP connections stay warm while it has a Run and close 5 minutes after its last.
  return Effect.acquireUseRelease(
    Effect.sync(() => dependencies.mcpPool.beginRun(input.session.id)),
    () => withRetainedScratchDirectory(input.session.id, runPiAgentKernelTurn(input, dependencies)),
    (endRun) => Effect.sync(endRun),
  )
}

function runPiAgentKernelTurn(
  originalInput: AgentKernelRunInput,
  dependencies: Parameters<typeof runPiAgentKernel>[1],
) {
  return Effect.gen(function* () {
    const launchReporter = createWorktreeLaunchReporter(originalInput)
    const {
      projectPath,
      executionPath,
      preparedEnvironment,
      input,
      visualizationDirectory,
      scratchDirectory,
      extensionFactories,
      docsBundlePath,
    } = yield* prepareTurnResources(originalInput, launchReporter, dependencies)
    const sessionsExtensionFactory = createRunSessionsExtension(
      input,
      executionPath,
      projectPath,
      scratchDirectory,
    )
    const resolveAuthorizationMode = () =>
      resolveEffectiveAuthorizationMode(
        input.session.id,
        input.runAuthorizationOverride,
        input.authorityCallerId,
      )
    const browserPreviewResources = createBrowserPreviewRuntimeResources({
      enabled: dependencies.enableBrowserPreviewAutomation,
      sessionId: input.session.id,
      workingPath: executionPath,
      service: dependencies.browserPreviewAutomation,
      resolveAuthorizationMode,
    })
    const trustedExtensionFactories = createRunTrustedExtensionFactories({
      sessionId: input.session.id,
      runId: input.runId,
      projectPath,
      chat: isChatSession(input.session),
      browserPreview: browserPreviewResources,
      projectActions: dependencies.projectActions,
      docs: dependencies.docs,
      docsBundlePath,
      visualizationCheck: dependencies.visualizationCheck,
      resolveAuthorizationMode,
      ...(scratchDirectory ? { scratchDirectory } : {}),
    })
    const systemPromptAppendices = [
      ...browserPreviewResources.systemPromptAppendices,
      ...movedChatFolderSystemPrompt(input.session),
    ]
    launchReporter.reportTaskStarting(executionPath)
    const runContext = {
      ...dependencies.runtimeExtensionIsolation,
      workingPath: executionPath,
      preparedEnvironment,
      sessionsExtensionFactory,
      extensionFactories,
      ...(visualizationDirectory ? { visualizationDirectory } : {}),
      ...(scratchDirectory ? { scratchDirectory } : {}),
      ...browserPreviewResources,
      systemPromptAppendices,
      trustedExtensionFactories,
    }
    return yield* Effect.tryPromise({
      try: () =>
        hasWaggleRunOptions(input)
          ? runPiWaggle({ ...input, ...runContext })
          : runPiSession({ ...input, ...runContext }),
      catch: toAgentKernelError,
    })
  })
}
