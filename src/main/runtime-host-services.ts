import * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import {
  migrateOpenWaggleMcpFilesAtHostStart,
  migrateOpenWaggleMcpSignInsAfterHostStart,
  stopOpenWaggleMcpSignInMigration,
} from './adapters/pi/mcp/openwaggle-mcp-migration'
import { migrateLegacyProviderCredentialsOnHostStart } from './adapters/pi/pi-legacy-provider-credentials'
import { logKeychainSecretsAwaitingMove } from './adapters/secrets/keychain-secrets-awaiting-move'
import { runSessionScratchSweepBackground } from './adapters/session-scratch-sweep-background'
import {
  installSessionModelDownloadHold,
  runSessionSemanticDiscoveryBackground,
} from './adapters/session-semantic-discovery-background'
import { migrateLegacyProviderReferences } from './adapters/sqlite-legacy-provider-rename-migration'
import { migrateLegacySessionCapabilityGrants } from './adapters/sqlite-legacy-session-capability-migration'
import { migrateLegacyThinkingLevels } from './adapters/sqlite-legacy-thinking-level-migration'
import { clearImplicitProjectDefaultModels } from './adapters/sqlite-project-default-model-clean-slate'
import { runWalCheckpointBackground } from './adapters/sqlite-wal-checkpoint-background'
import { runAutomaticWorktreeRemovalBackground } from './application/automatic-worktree-removal'
import { runSessionWorktreeLockBackground } from './application/session-worktree-lock-pass'
import { runWorktreeInventoryWarmBackground } from './application/worktree-inventory-background'
import { activateTrustedMainExtensionsForActiveProjectSafely } from './application/extension-trusted-main-activation-service'
import { runFollowUpEditHoldExpiryBackground } from './application/follow-up-edit-hold-expiry'
import {
  installChangeRequestSnapshotFollower,
  installLinkedChangeRequestRefresh,
} from './application/linked-change-request-refresh'
import { installLinkedIssueRefresh } from './application/linked-issue-refresh'
import {
  type DiscoveredSessionCreator,
  runPiSessionDiscoveryBackground,
} from './application/pi-session-discovery'
import { runSessionExportRecoveryBackground } from './application/session-export-recovery'
import { installSessionTitleWorker } from './application/session-title-scheduler'
import { runProviderSignInChecksBackground } from './auth/provider-sign-in-operations'
import { runDesktopNotificationsBackground } from './session-host/desktop-notification-background'
import { runHiveAncestorRefreshBackground } from './session-host/hive-ancestor-refresh-background'
import { installHiveParentWake } from './session-host/hive-parent-wake-installer'
import { installVisualizationCheck } from './session-host/visualization-check-installer'
import { installChangeRequestPageSources } from './session-host/change-request-page-sources'
import { installLinkedChangeRequestSources } from './session-host/linked-change-request-sources'
import { runParallelWaggleBackground } from './session-host/parallel-waggle-background'
import { runScheduledTaskSchedulerBackground } from './session-host/scheduled-task-scheduler'
import { installAppSessionToolGateway } from './session-host/session-tool-gateway-installer'
import { runTranscriptTermRepairBackground } from './store/session-details/snapshot-transcript-term-projection'
import { runUsageStatisticsReporterBackground } from './usage-statistics/usage-statistics-reporter-background'
import { STANDALONE_COMMANDS } from './runtime-wiring'

export interface HostServiceOptions<R> {
  /**
   * The Session Host's lifecycle create, which Pi session discovery lists sessions through. The
   * Session Host entry passes it in, because the lifecycle's dispatcher depends on this runtime.
   * Without it discovery does not run.
   */
  readonly createDiscoveredSession?: DiscoveredSessionCreator<R>
}

/**
 * Host services that must run before the Host serves its first client: the migrations every read
 * depends on, the session tool gateway, the Hive wake, Follow-up edit-hold expiry, the Title worker (a Spawn or
 * Launch asks it for a title, and a request before it is installed is dropped) and the model download hold. Anything that can
 * wait starts once the Host listens (`startHostServicesOnceListening`, A-F8).
 */
export function startHostBackgroundServices() {
  return Effect.gen(function* () {
    // SQLite checkpoints on a worker thread, not inside the Host's commits (#357). Not awaited:
    // until the worker reports ready the connection keeps checkpointing itself, as before.
    yield* Effect.forkScoped(runWalCheckpointBackground())
    // Before anything reads a Session's thinking level or starts a Run.
    yield* migrateLegacyThinkingLevels
    // Before the session tool gateway or a Run reads a Session's capability grant.
    yield* migrateLegacySessionCapabilityGrants
    // Before anything resolves a stored model reference or provider credential (Pi 1.0.3 renamed
    // `azure-openai-responses` to `azure` without migrating them).
    yield* migrateLegacyProviderReferences
    // Before anything resolves a new Session's default model (ADR 0074's clean slate).
    yield* clearImplicitProjectDefaultModels
    yield* migrateLegacyProviderCredentialsOnHostStart
    // Before Settings, the CLI, or a Run reads MCP configuration (ADR 0051 migration). Files only:
    // old sign-ins read the keychain, which can stall for minutes, so they wait until the Host
    // serves clients (`startHostServicesAfterListening`).
    yield* Effect.promise(() => migrateOpenWaggleMcpFilesAtHostStart())
    yield* installAppSessionToolGateway
    // Before the first Run settles: an idle parent whose Workers report gets a Run (Hive wake).
    yield* installHiveParentWake
    // Before the first Run settles: the Host checks the visualizations a reply references (ADR 0111).
    yield* installVisualizationCheck
    yield* runFollowUpEditHoldExpiryBackground
    yield* installSessionTitleWorker
    // Before any client: its first status read can find a branch's change request to link.
    yield* installLinkedChangeRequestSources
    // The Pull requests page's projects and its sessionless change event (ADR 0108).
    yield* installChangeRequestPageSources
    // Before any client: a read the first status makes updates linked snapshots.
    yield* installChangeRequestSnapshotFollower
    // Before any client: a new link is read once, and a window's list reads its stale links.
    yield* installLinkedChangeRequestRefresh
    yield* installLinkedIssueRefresh
    // Before any client: its first readiness read can start the model download, which holds the
    // Host while it runs, long before the indexers' quiet start.
    yield* installSessionModelDownloadHold
  })
}

/**
 * How long the background indexers wait after the Host listens. Transcript term repair and
 * semantic preparation run SQLite and embedding work on the Host's thread; on a freshly opened
 * 20k-node profile one pass stalled the loop for 6-11 s, before the Host listened and then before
 * it answered its first client. The window's and the CLI's first requests come first.
 */
export const BACKGROUND_INDEXING_START_DELAY = Duration.seconds(5)

function afterQuietStart<A, E, R>(indexer: Effect.Effect<A, E, R>) {
  return Effect.forkScoped(
    Effect.sleep(BACKGROUND_INDEXING_START_DELAY).pipe(Effect.andThen(indexer)),
  )
}

/**
 * The Change request watch poller (`change-request-watch-installer.ts`). Only the Host starts it,
 * so the standalone commands' bundle leaves its poller, delivery and their imports out
 * (`STANDALONE_COMMANDS`, about 6 KB of `cli-main.js`); the Host's bundles import it here.
 */
const runChangeRequestWatchesBackground = STANDALONE_COMMANDS
  ? Effect.void
  : Effect.promise(() => import('./session-host/change-request-watch-installer')).pipe(
      Effect.flatMap((module) => module.runChangeRequestWatchesBackground),
    )

/**
 * Host services that start once the Host serves clients, in the scope of the services above
 * (A-F8). None of them answers a client request: export recovery, the scratch sweep, Desktop
 * notifications, Parallel Waggle groups (a stopped fan-out finishes, an automatic Fusion starts),
 * the scheduler (it settles interrupted firings before it forks), Pi session discovery, the Usage
 * statistics reporter, the Hive ancestor refresh, Automatic worktree removal, the provider sign-in
 * checks while a desktop app is connected, the background indexers after a quiet delay, and
 * trusted-main extension activation, which runs user code for as long as it takes.
 */
export function startHostServicesOnceListening<R = never>(options: HostServiceOptions<R> = {}) {
  return Effect.gen(function* () {
    yield* runSessionExportRecoveryBackground
    yield* runSessionScratchSweepBackground
    // Before the scheduler, so a task it stops for attention is announced (ADR 0062).
    yield* runDesktopNotificationsBackground
    // Keeps each parent's Running Workers current in the windows (ADR 0065).
    yield* runHiveAncestorRefreshBackground
    // After the tool gateway and title worker: a Launch schedule's Session gets its title.
    yield* runScheduledTaskSchedulerBackground
    // After the tool gateway: a watch's wake starts a Run, which may use the Session's tools.
    yield* runChangeRequestWatchesBackground
    if (options.createDiscoveredSession) {
      yield* runPiSessionDiscoveryBackground(options.createDiscoveredSession)
    }
    // After the tool gateway: it launches the members a stopped Host never launched.
    yield* runParallelWaggleBackground
    yield* runUsageStatisticsReporterBackground
    yield* runAutomaticWorktreeRemovalBackground
    // Locks open Sessions' worktrees made before OpenWaggle locked them (ADR 0104).
    yield* runSessionWorktreeLockBackground
    yield* runWorktreeInventoryWarmBackground
    // Expired provider sign-ins, checked only while a desktop app shows them (ADR 0079).
    yield* runProviderSignInChecksBackground
    yield* afterQuietStart(runTranscriptTermRepairBackground)
    yield* afterQuietStart(runSessionSemanticDiscoveryBackground)
    yield* activateTrustedMainExtensionsForActiveProjectSafely()
  })
}

/**
 * Host work that starts once the Host serves clients and that start never waits for: the MCP
 * sign-in migration, which reads the keychain. MCP connections and sign-ins wait for it instead.
 */
export function startHostServicesAfterListening() {
  void logKeychainSecretsAwaitingMove()
  return migrateOpenWaggleMcpSignInsAfterHostStart()
}

/**
 * At Host stop, before the stores close: the MCP sign-in migration writes nothing more, and what
 * it is writing gets a bounded time to finish.
 */
export function stopHostServicesAfterListening() {
  return stopOpenWaggleMcpSignInMigration()
}
