import { Layer } from 'effect'
import * as Effect from 'effect/Effect'
import { createLogger } from '../../logger'
import * as Option from 'effect/Option'
import { ActionCatalogService } from '../../ports/action-catalog-service'
import { SessionTitleGenerator } from '../../ports/session-title-generator'
import { ActionRunService } from '../../ports/action-run-service'
import {
  type AgentKernelRunInput,
  AgentKernelService,
  type AgentKernelSessionInput,
  type CompactAgentKernelSessionInput,
  type ForkAgentKernelSessionInput,
  type NavigateAgentKernelSessionInput,
} from '../../ports/agent-kernel-service'
import { BrowserPreviewAutomationService } from '../../ports/browser-preview-automation-service'
import { DocsBundleService } from '../../ports/docs-bundle-service'
import { ExtensionLifecycleRepository } from '../../ports/extension-lifecycle-repository'
import { ExtensionManagerService } from '../../ports/extension-manager-service'
import { ExtensionProjectOverridesRepository } from '../../ports/extension-project-overrides-repository'
import { InlineVisualizationService } from '../../ports/inline-visualization-service'
import { SessionWorkspaceResourceRepository } from '../../ports/session-workspace-resource-repository'
import { TerminalService } from '../../ports/terminal-service'
import { WorkspacePreparationService } from '../../ports/workspace-preparation-service'
import { SettingsService } from '../../services/settings-service'
import type { McpConnectionPool } from '../mcp/pool/mcp-connection-pool-api'
import type { PiRuntimeExtensionIsolationInput } from './agent-kernel/runtime-extension-isolation'
import {
  compactPiSession,
  forkPiSession,
  getPiContextUsage,
  getPiExtensionCommands,
  getPiSessionSnapshot,
  navigatePiSessionTree,
} from './agent-kernel/session-operations'
import { createPiSession } from './agent-kernel/session-runtime'
import { InlineVisualizationCheck } from '../../ports/inline-visualization-check'
import { createOpenWaggleDocsToolServices } from './openwaggle-docs-tool-services'
import {
  listRuntimeEnabledPackages,
  type OpenWagglePiExtensionSelectionServices,
} from './openwaggle-pi-extension-selection'
import { recordRuntimeLoadFailure } from './openwaggle-pi-runtime-failure-recording'
import { runPiAgentKernel } from './pi-agent-kernel-run'
import { refreshWebSearchRuntime } from './web-access/web-search-runtime'
import { webSearchKeyStore } from '../web-search/web-search-key-store'

const logger = createLogger('pi-agent-kernel')

function toAgentKernelError(error: unknown) {
  return error instanceof Error ? error : new Error(String(error))
}

export function readBrowserPreviewAutomationEnabled(settings: {
  readonly get: () => Effect.Effect<{ readonly enableAgentBrowserAccess: boolean }, unknown>
}) {
  return settings.get().pipe(
    Effect.map((snapshot) => snapshot.enableAgentBrowserAccess),
    Effect.catchCause((cause) =>
      Effect.sync(() => {
        logger.warn('Failed to read browser preview agent access; disabling it', {
          cause: String(cause),
        })
        return false
      }),
    ),
  )
}

function loadEnabledOpenWaggleExtensionPackages(
  input: AgentKernelSessionInput,
  extensionSelectionServices: OpenWagglePiExtensionSelectionServices,
) {
  return input.session.projectPath
    ? listRuntimeEnabledPackages(input.session.projectPath, extensionSelectionServices).pipe(
        Effect.catch((error) =>
          Effect.sync(() => {
            logger.warn('Failed to resolve OpenWaggle extension runtime packages', {
              projectPath: input.session.projectPath,
              error: error instanceof Error ? error.message : String(error),
            })
            return []
          }),
        ),
      )
    : Effect.succeed([])
}

function loadPiRuntimeExtensionIsolationInput(
  input: AgentKernelSessionInput,
  extensionSelectionServices: OpenWagglePiExtensionSelectionServices,
) {
  return loadEnabledOpenWaggleExtensionPackages(input, extensionSelectionServices).pipe(
    Effect.map((enabledOpenWaggleExtensionPackages) => ({
      enabledOpenWaggleExtensionPackages,
      recordOpenWaggleExtensionRuntimeFailure: (selection, error, operation) =>
        recordRuntimeLoadFailure({
          selection,
          error,
          extensionSelectionServices,
          logger,
          operation,
        }),
    })),
  ) satisfies Effect.Effect<PiRuntimeExtensionIsolationInput>
}

function readPiAgentKernelDependencies() {
  return Effect.gen(function* () {
    const extensionSelectionServices = {
      manager: yield* ExtensionManagerService,
      lifecycleRepository: yield* ExtensionLifecycleRepository,
      projectOverridesRepository: yield* ExtensionProjectOverridesRepository,
    } satisfies OpenWagglePiExtensionSelectionServices
    const settingsService = yield* SettingsService
    const titleGenerator = Option.getOrUndefined(yield* Effect.serviceOption(SessionTitleGenerator))
    return {
      extensionSelectionServices,
      inlineVisualizationService: yield* InlineVisualizationService,
      projectActions: {
        catalog: yield* ActionCatalogService,
        runs: yield* ActionRunService,
        workspaces: yield* SessionWorkspaceResourceRepository,
      },
      preparation: yield* WorkspacePreparationService,
      terminalService: yield* TerminalService,
      browserPreviewAutomationService: yield* BrowserPreviewAutomationService,
      settingsService,
      visualizationCheck: yield* InlineVisualizationCheck,
      titleGenerator,
      docs: createOpenWaggleDocsToolServices({
        docsBundle: yield* DocsBundleService,
        extensionSelection: extensionSelectionServices,
      }),
    }
  })
}

/** The agent kernel; its Runs lease MCP connections from the Host's pool. */
export const piAgentKernelLayer = (mcpPool: McpConnectionPool) =>
  Layer.effect(
    AgentKernelService,
    Effect.gen(function* () {
      const {
        extensionSelectionServices,
        inlineVisualizationService,
        projectActions,
        preparation,
        terminalService,
        browserPreviewAutomationService,
        settingsService,
        visualizationCheck,
        titleGenerator,
        docs,
      } = yield* readPiAgentKernelDependencies()

      return AgentKernelService.of({
        createSession: (input) =>
          Effect.tryPromise({
            try: () => createPiSession(input.projectPath),
            catch: toAgentKernelError,
          }),

        run: (input: AgentKernelRunInput) =>
          Effect.gen(function* () {
            const runtimeExtensionIsolation = yield* loadPiRuntimeExtensionIsolationInput(
              input,
              extensionSelectionServices,
            )
            const enableBrowserPreviewAutomation =
              yield* readBrowserPreviewAutomationEnabled(settingsService)
            // Settings > Web search and its keys, as they are now: a change applies to this Run.
            yield* refreshWebSearchRuntime(settingsService, webSearchKeyStore())
            return yield* runPiAgentKernel(input, {
              runtimeExtensionIsolation,
              projectActions,
              preparation,
              inlineVisualization: inlineVisualizationService,
              terminal: terminalService,
              browserPreviewAutomation: browserPreviewAutomationService,
              enableBrowserPreviewAutomation,
              docs,
              visualizationCheck,
              mcpPool,
              settings: settingsService,
              ...(titleGenerator ? { titleGenerator } : {}),
            })
          }),

        listExtensionCommands: (input: AgentKernelSessionInput) =>
          Effect.gen(function* () {
            const runtimeExtensionIsolation = yield* loadPiRuntimeExtensionIsolationInput(
              input,
              extensionSelectionServices,
            )
            return yield* Effect.tryPromise({
              try: () => getPiExtensionCommands({ ...input, ...runtimeExtensionIsolation }),
              catch: toAgentKernelError,
            })
          }),

        getContextUsage: (input: AgentKernelSessionInput) =>
          Effect.gen(function* () {
            const runtimeExtensionIsolation = yield* loadPiRuntimeExtensionIsolationInput(
              input,
              extensionSelectionServices,
            )

            return yield* Effect.tryPromise({
              try: () => getPiContextUsage({ ...input, ...runtimeExtensionIsolation }),
              catch: toAgentKernelError,
            })
          }),

        getSessionSnapshot: (input: AgentKernelSessionInput) =>
          Effect.gen(function* () {
            const runtimeExtensionIsolation = yield* loadPiRuntimeExtensionIsolationInput(
              input,
              extensionSelectionServices,
            )

            return yield* Effect.tryPromise({
              try: () => getPiSessionSnapshot({ ...input, ...runtimeExtensionIsolation }),
              catch: toAgentKernelError,
            })
          }),

        compact: (input: CompactAgentKernelSessionInput) =>
          Effect.gen(function* () {
            const runtimeExtensionIsolation = yield* loadPiRuntimeExtensionIsolationInput(
              input,
              extensionSelectionServices,
            )

            return yield* Effect.tryPromise({
              try: () => compactPiSession({ ...input, ...runtimeExtensionIsolation }),
              catch: toAgentKernelError,
            })
          }),

        navigateTree: (input: NavigateAgentKernelSessionInput) =>
          Effect.gen(function* () {
            const runtimeExtensionIsolation = yield* loadPiRuntimeExtensionIsolationInput(
              input,
              extensionSelectionServices,
            )

            return yield* Effect.tryPromise({
              try: () => navigatePiSessionTree({ ...input, ...runtimeExtensionIsolation }),
              catch: toAgentKernelError,
            })
          }),

        forkSession: (input: ForkAgentKernelSessionInput) =>
          Effect.gen(function* () {
            const runtimeExtensionIsolation = yield* loadPiRuntimeExtensionIsolationInput(
              input,
              extensionSelectionServices,
            )

            return yield* Effect.tryPromise({
              try: () => forkPiSession({ ...input, ...runtimeExtensionIsolation }),
              catch: toAgentKernelError,
            })
          }),
      })
    }),
  )
