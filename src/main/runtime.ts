import * as Deferred from 'effect/Deferred'
import type { Effect as EffectType } from 'effect/Effect'
import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import * as Layer from 'effect/Layer'
import * as ManagedRuntime from 'effect/ManagedRuntime'
import { AgentRequestedWaggleServiceLive } from './adapters/agent-requested-waggle-adapter'
import { LiveAgentRunInterruptionService } from './adapters/agent-run-interruption-service'
import { FilesystemDocsBundleLive } from './adapters/filesystem-docs-bundle-service'
import { FilesystemInlineVisualizationLive } from './adapters/filesystem-inline-visualization-service'
import { FilesystemSessionExportArtifactWriterLive } from './adapters/filesystem-session-export-artifact-writer'
import { FilesystemSessionExportResourceResolverLive } from './adapters/filesystem-session-export-resource-resolver'
import { FilesystemSessionResourceStoreLive } from './adapters/filesystem-session-resource-store'
import { FilesystemWorkspaceFileLive } from './adapters/filesystem-workspace-file-service'
import { LocalSessionCredentialVerifierLive } from './adapters/local-session-credential-verifier'
import { PiSessionTranscriptRepairLive } from './adapters/pi/agent-kernel/snapshot-entry-id-repair'
import { PiAgentSteeringServiceLive } from './adapters/pi/pi-agent-steering-adapter'
import { registerPiBundledOAuthFlows } from './adapters/pi/pi-bundled-oauth'
import { PiProviderAccountServicesLive } from './adapters/pi/provider-usage/provider-usage-service-live'
import { PiProviderOAuthLive } from './adapters/pi/pi-provider-oauth-service'
import { PiProviderProbeLive } from './adapters/pi/pi-provider-probe-adapter'
import { ProviderServiceLive } from './adapters/pi/pi-provider-service'
import { PiSessionOrchestrationUpdateDeliveryServiceLive } from './adapters/pi/pi-session-orchestration-update-delivery-service'
import { PiSessionReportDeliveryServiceLive } from './adapters/pi/pi-session-report-delivery-service'
import { PiSessionTreePreferencesLive } from './adapters/pi/pi-session-tree-preferences-service'
import { LazyPiUsageCostScannerLive } from './adapters/pi/usage-cost/lazy-pi-usage-cost-scanner'
import { SqliteUsageCostHostRecordsLive } from './adapters/sqlite-usage-cost-managed-worktrees'
import { LazyProjectSyntaxCatalogReaderLive } from './adapters/lazy-project-syntax-catalog-reader'
import { PiThinkingLevelDefaultLive } from './adapters/pi/pi-thinking-level-default-service'
import { SecureSessionResourceImageFetcherLive } from './adapters/secure-session-resource-image-fetcher'
import { LiveSessionControlAttachmentService } from './adapters/session-control-attachment-service'
import { SessionControlIdentityServiceLive } from './adapters/session-control-identity-service'
import { SessionControlRunExecutorLive } from './adapters/session-control-run-executor'
import { SessionLifecycleIdentityServiceLive } from './adapters/session-lifecycle-identity-service'
import { SessionLifecyclePreparationServiceLive } from './adapters/session-lifecycle-preparation-service'
import { SharpSessionResourceImageValidatorLive } from './adapters/sharp-session-resource-image-validator'
import { SharpSessionResourceThumbnailerLive } from './adapters/sharp-session-resource-thumbnailer'
import { SqliteSessionOutputRetryRepositoryLive } from './adapters/sqlite-session-output-retry-repository'
import { SqliteSessionRepositoryLive as SqliteSessionRepositoryWithoutRepairLive } from './adapters/sqlite-session-repository'
import { SqliteSessionResourceCleanupRepositoryLive } from './adapters/sqlite-session-resource-cleanup-repository'
import { SqliteSessionResourceRepositoryLive } from './adapters/sqlite-session-resource-repository'
import { UsageStatisticsServicesLive } from './adapters/usage-statistics-recorder-live'
import { WorkspaceProjectAuthorizationLive } from './adapters/workspace-project-authorization'
import { ActiveProjectChangeServiceLive } from './application/active-project-change-service'
import { promptCacheWarming } from './application/prompt-cache-warming'
import { SessionWaitServiceLive } from './application/session-wait-service'
import { makeSourceControlSettingsAccess } from './application/source-control-settings-access'
import { installHostIdleSlim } from './host-idle-slim'
import { startMcpHostServices } from './mcp-host-start'
import {
  closeHostMcpConnections,
  HostPiAgentKernelLive,
  McpServicesLive,
} from './mcp-runtime-layers'
import { OperationAdapterLive } from './operation-adapter-layer'
import {
  ActionKernelServicesLive,
  ActionServicesLive,
  SessionProjectionWithActionsLive as SqliteSessionProjectionRepositoryLive,
} from './runtime-action-services'
import { DesktopServicesLive } from './runtime-desktop-services'
import { ExtensionRuntimeSelectionLive } from './runtime-extension-selection'
import {
  ExtensionHostServicesLive,
  MemoryWithExtensionProvidersLive,
} from './runtime-memory-services'
import { HiveWorkerCleanupServicesLive } from './runtime-hive-cleanup-services'
import { SessionWorktreeActionsLive } from './application/session-worktree-actions-layer'
import {
  type HostServiceOptions,
  startHostBackgroundServices,
  startHostServicesAfterListening,
  startHostServicesOnceListening,
  stopHostServicesAfterListening,
} from './runtime-host-services'
import { installPiRuntimeIntegration } from './runtime-pi-integration'
import { PiSessionContinuationServicesLive } from './runtime-pi-session-discovery-services'
import { SessionControlPersistenceLive } from './runtime-session-control-persistence'
import { SessionTitleServicesLive } from './runtime-session-title-services'
import { AppDatabaseLive } from './services/database-service'
import { AppLogger } from './services/logger-service'
import { SettingsService } from './services/settings-service'
import { configureSourceControlSettingsAccess } from './services/source-control/source-control-runtime'
import { PlatformServicesLive } from './platform/platform-services'
import { installEffectRunners, WaggleServicesLive } from './runtime-wiring'

const SqliteSessionRepositoryLive = SqliteSessionRepositoryWithoutRepairLive.pipe(
  Layer.provide(PiSessionTranscriptRepairLive),
)
const SessionResourceRepositoryLive = SqliteSessionResourceRepositoryLive.pipe(
  Layer.provide(AppDatabaseLive),
)
const SessionResourceCleanupRepositoryLive = SqliteSessionResourceCleanupRepositoryLive.pipe(
  Layer.provide(AppDatabaseLive),
)
const SessionOutputRetryRepositoryLive = SqliteSessionOutputRetryRepositoryLive.pipe(
  Layer.provide(AppDatabaseLive),
)
const ProviderServiceWithExtensionSelectionLive = ProviderServiceLive.pipe(
  Layer.provide(ExtensionRuntimeSelectionLive),
)
const PiProviderProbeWithExtensionSelectionLive = PiProviderProbeLive.pipe(
  Layer.provide(ExtensionRuntimeSelectionLive),
)
const PiAgentKernelWithExtensionSelectionLive = HostPiAgentKernelLive.pipe(
  Layer.provide(
    Layer.mergeAll(
      ExtensionRuntimeSelectionLive,
      ActionKernelServicesLive,
      FilesystemInlineVisualizationLive,
      FilesystemDocsBundleLive,
      DesktopServicesLive,
      SettingsService.Live,
    ),
  ),
)
const ActiveProjectChangeDependenciesLive = Layer.mergeAll(
  AppLogger.Live,
  SettingsService.Live,
  FilesystemDocsBundleLive,
  ExtensionRuntimeSelectionLive,
  ExtensionHostServicesLive,
  SessionResourceRepositoryLive,
  FilesystemSessionResourceStoreLive,
  SecureSessionResourceImageFetcherLive,
  SharpSessionResourceImageValidatorLive,
  SqliteSessionProjectionRepositoryLive,
  SqliteSessionRepositoryLive,
  PiThinkingLevelDefaultLive,
)
const ActiveProjectChangeWithDependenciesLive = ActiveProjectChangeServiceLive.pipe(
  Layer.provide(ActiveProjectChangeDependenciesLive),
)

const SessionExportResourceResolverWithDatabaseLive =
  FilesystemSessionExportResourceResolverLive.pipe(Layer.provide(AppDatabaseLive))
const SessionControlAttachmentWithDatabaseLive = LiveSessionControlAttachmentService.pipe(
  Layer.provide(AppDatabaseLive),
)
const SessionLifecyclePreparationWithDependenciesLive = SessionLifecyclePreparationServiceLive.pipe(
  Layer.provide(
    Layer.mergeAll(
      AppDatabaseLive,
      SettingsService.Live,
      PiAgentKernelWithExtensionSelectionLive,
      PiThinkingLevelDefaultLive,
      ProviderServiceWithExtensionSelectionLive,
    ),
  ),
)
const SessionWaitWithDependenciesLive = SessionWaitServiceLive.pipe(
  Layer.provide(SessionControlPersistenceLive),
)
const SessionReportDeliveryWithDependenciesLive = PiSessionReportDeliveryServiceLive.pipe(
  Layer.provide(SessionControlPersistenceLive),
)
const SessionOrchestrationUpdateDeliveryWithDependenciesLive =
  PiSessionOrchestrationUpdateDeliveryServiceLive.pipe(Layer.provide(SessionControlPersistenceLive))
const AgentRequestedWaggleWithDependenciesLive = AgentRequestedWaggleServiceLive.pipe(
  Layer.provide(
    Layer.mergeAll(
      ExtensionRuntimeSelectionLive,
      ProviderServiceWithExtensionSelectionLive,
      PiAgentKernelWithExtensionSelectionLive,
      SqliteSessionProjectionRepositoryLive,
      SqliteSessionRepositoryLive,
      SessionResourceRepositoryLive,
      FilesystemSessionResourceStoreLive,
      SharpSessionResourceImageValidatorLive,
      SettingsService.Live,
    ),
  ),
)
const SessionControlRunExecutorWithDependenciesLive = SessionControlRunExecutorLive.pipe(
  Layer.provide(
    Layer.mergeAll(
      ExtensionRuntimeSelectionLive,
      ProviderServiceWithExtensionSelectionLive,
      PiAgentKernelWithExtensionSelectionLive,
      AgentRequestedWaggleWithDependenciesLive,
      SqliteSessionProjectionRepositoryLive,
      SqliteSessionRepositoryLive,
      SessionResourceRepositoryLive,
      FilesystemSessionResourceStoreLive,
      SharpSessionResourceImageValidatorLive,
      SettingsService.Live,
      SessionControlAttachmentWithDatabaseLive,
      AppDatabaseLive,
      SessionControlPersistenceLive,
      PiSessionContinuationServicesLive.pipe(Layer.provide(ExtensionRuntimeSelectionLive)),
      MemoryWithExtensionProvidersLive,
    ),
  ),
)
const SessionControlServicesLive = Layer.mergeAll(
  SessionControlPersistenceLive,
  SessionControlIdentityServiceLive,
  SessionLifecycleIdentityServiceLive,
  SessionLifecyclePreparationWithDependenciesLive,
  SessionControlRunExecutorWithDependenciesLive,
  SessionControlAttachmentWithDatabaseLive,
  LiveAgentRunInterruptionService,
  PiAgentSteeringServiceLive,
  LocalSessionCredentialVerifierLive,
  SessionWaitWithDependenciesLive,
  SessionReportDeliveryWithDependenciesLive,
  SessionOrchestrationUpdateDeliveryWithDependenciesLive,
  FilesystemSessionExportArtifactWriterLive,
  SessionExportResourceResolverWithDatabaseLive,
  HiveWorkerCleanupServicesLive,
)

registerPiBundledOAuthFlows()

const AppServicesLayer = Layer.mergeAll(
  ActionServicesLive,
  PlatformServicesLive,
  AppLogger.Live,
  AppDatabaseLive,
  SettingsService.Live,
  ActiveProjectChangeWithDependenciesLive,
  FilesystemDocsBundleLive,
  ExtensionRuntimeSelectionLive,
  ExtensionHostServicesLive,
  SessionResourceRepositoryLive,
  SessionResourceCleanupRepositoryLive,
  SessionOutputRetryRepositoryLive,
  FilesystemSessionResourceStoreLive,
  SecureSessionResourceImageFetcherLive,
  SharpSessionResourceImageValidatorLive,
  SharpSessionResourceThumbnailerLive,
  SqliteSessionProjectionRepositoryLive,
  SqliteSessionRepositoryLive,
  PiSessionContinuationServicesLive.pipe(Layer.provide(ExtensionRuntimeSelectionLive)),
  SessionTitleServicesLive.pipe(Layer.provide(ExtensionRuntimeSelectionLive)),
  PiAgentKernelWithExtensionSelectionLive,
  McpServicesLive,
  PiProviderAccountServicesLive,
  PiProviderProbeWithExtensionSelectionLive,
  PiProviderOAuthLive,
  ProviderServiceWithExtensionSelectionLive,
  PiSessionTreePreferencesLive,
  LazyPiUsageCostScannerLive,
  SqliteUsageCostHostRecordsLive.pipe(Layer.provide(AppDatabaseLive)),
  LazyProjectSyntaxCatalogReaderLive,
  PiThinkingLevelDefaultLive,
  // Presets, Lineups and Parallel Waggle's groups, on the runtime's one provider service.
  WaggleServicesLive.pipe(Layer.provide(ProviderServiceWithExtensionSelectionLive)),
  FilesystemWorkspaceFileLive,
  OperationAdapterLive,
  SessionControlServicesLive,
  WorkspaceProjectAuthorizationLive,
  FilesystemInlineVisualizationLive,
  DesktopServicesLive,
  UsageStatisticsServicesLive,
  // Memory's Host UI channels; the Run executor's layer too, one instance.
  MemoryWithExtensionProvidersLive,
)

/** The Hive's worktree actions run on the services Settings > Worktrees uses. */
const AppLayer = SessionWorktreeActionsLive.pipe(Layer.provideMerge(AppServicesLayer))

let currentRuntime = ManagedRuntime.make(AppLayer)
let stopHostOwnedServices: (() => Promise<void>) | null = null
/** Resolved once the Host serves clients; the owned services' later part waits for it. */
let hostListening: Deferred.Deferred<void> | null = null

installEffectRunners(getAppRuntime)

export type AppServices =
  typeof AppLayer extends Layer.Layer<infer R, infer _E, infer _RIn> ? R : never

function getAppRuntime() {
  return currentRuntime
}

export async function initializeAppRuntime() {
  // Settings shared with Pi, and prompt cache warming, before anything loads Settings or runs.
  await installPiRuntimeIntegration()
  await getAppRuntime().runPromise(
    Effect.gen(function* () {
      const settings = yield* SettingsService
      configureSourceControlSettingsAccess(makeSourceControlSettingsAccess(settings))
    }),
  )
}

export async function disposeAppRuntime() {
  await stopHostServicesAfterListening()
  await stopSessionHostOwnedServices()
  // Stdio MCP servers must not outlive the Host.
  await closeHostMcpConnections()
  await getAppRuntime().dispose()
}

/** Once the Host serves clients; Host start does not wait for it. */
export async function startSessionHostServicesAfterListening() {
  const listening = hostListening
  if (listening) await getAppRuntime().runPromise(Deferred.succeed(listening, undefined))
  await startHostServicesAfterListening()
}

export async function startSessionHostOwnedServices(options: HostServiceOptions<AppServices> = {}) {
  if (stopHostOwnedServices) return
  // Host-only: the desktop app's MCP channels are all Host-backed (ADR 0051).
  startMcpHostServices({ runEffect: runAppEffect })
  // Background work waits for a client; without one the Host slims down (A-F9, decision 4).
  installHostIdleSlim()
  promptCacheWarming().start()
  const started = Promise.withResolvers<void>()
  let didStart = false
  const listening = Deferred.makeUnsafe<void>()
  hostListening = listening
  const fiber = getAppRuntime().runFork(
    Effect.scoped(
      Effect.gen(function* () {
        yield* startHostBackgroundServices()
        yield* Effect.sync(() => {
          didStart = true
          started.resolve()
        })
        // Deferrable work starts only once the Host serves clients (A-F8).
        yield* Deferred.await(listening)
        yield* startHostServicesOnceListening(options)
        return yield* Effect.never
      }),
    ),
  )
  stopHostOwnedServices = async () => {
    stopHostOwnedServices = null
    hostListening = null
    await getAppRuntime().runPromise(Fiber.interrupt(fiber))
  }
  void getAppRuntime()
    .runPromise(Fiber.await(fiber))
    .then(() => {
      if (!didStart) {
        started.reject(new Error('Session Host-owned services stopped during startup.'))
      }
    })
  await started.promise
}

export async function stopSessionHostOwnedServices() {
  const stop = stopHostOwnedServices
  if (stop) await stop()
  await promptCacheWarming().stop()
}

export async function resetAppRuntimeForTests() {
  await disposeAppRuntime()
  currentRuntime = ManagedRuntime.make(AppLayer)
  installEffectRunners(getAppRuntime)
}

export function runAppEffect<A, E>(effect: EffectType<A, E, AppServices>) {
  return getAppRuntime().runPromise(effect)
}
