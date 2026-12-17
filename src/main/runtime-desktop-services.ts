import type * as SqlClient from 'effect/sql/SqlClient'
import { Effect, Layer } from 'effect'
import { FirstRunSetupLive } from './adapters/first-run/first-run-setup-live'
import { NodePtyTerminalServiceLive } from './adapters/node-pty-terminal-service'
import { makeOfflineDesktopCleanupExecutor } from './adapters/offline-desktop-cleanup'
import { RemoteBrowserPreviewAutomationServiceLive } from './adapters/remote-browser-preview-automation-service'
import { SqliteDesktopFenceRepositoryLive } from './adapters/sqlite-desktop-fence-repository'
import { SqliteDesktopOwnerRepositoryLive } from './adapters/sqlite-desktop-owner-repository'
import { SqliteTerminalOwnershipJournalLive } from './adapters/sqlite-terminal-ownership-journal'
import { makeDesktopServiceBroker } from './application/desktop-service-broker'
import { DesktopFenceRepository } from './ports/desktop-fence-repository'
import { DesktopOwnerRepository } from './ports/desktop-owner-repository'
import { DesktopServiceBroker } from './ports/desktop-service-broker'
import { AppDatabaseLive } from './services/database-service'
import { getSessionHostEventRuntime } from './session-host/session-host-events'

const hostInstanceId = () => getSessionHostEventRuntime().eventHub.hostInstanceId

const DesktopJournalLive = Layer.mergeAll(
  SqliteDesktopFenceRepositoryLive,
  SqliteDesktopOwnerRepositoryLive,
).pipe(Layer.provide(AppDatabaseLive))

const DesktopServiceBrokerLive = Layer.effect(
  DesktopServiceBroker,
  Effect.gen(function* () {
    const broker = makeDesktopServiceBroker({
      getHostInstanceId: hostInstanceId,
      fences: yield* DesktopFenceRepository,
      owners: yield* DesktopOwnerRepository,
      offlineExecute: makeOfflineDesktopCleanupExecutor(),
    })
    yield* Effect.addFinalizer(() => Effect.sync(() => broker.close()))
    return broker
  }),
).pipe(Layer.provide(DesktopJournalLive))

/**
 * PTYs, their history and their journal belong to the Session Host (ADR 0079). The database is a
 * parameter so a test can stop a real Host over this exact wiring.
 */
export function makeHostTerminalsLive<E, R>(database: Layer.Layer<SqlClient.SqlClient, E, R>) {
  return NodePtyTerminalServiceLive.pipe(
    Layer.provideMerge(
      SqliteTerminalOwnershipJournalLive(hostInstanceId).pipe(Layer.provide(database)),
    ),
  )
}

const HostTerminalsLive = makeHostTerminalsLive(AppDatabaseLive)

/**
 * The Session Host's desktop services. It owns terminals itself; the desktop app's browser tabs
 * stay in the window and are reached through the reverse bridge. The first-run dialog's machine
 * work (finding Ollama, writing the sample project) runs here too.
 */
export const DesktopServicesLive = Layer.mergeAll(
  DesktopServiceBrokerLive,
  HostTerminalsLive,
  RemoteBrowserPreviewAutomationServiceLive.pipe(Layer.provide(DesktopServiceBrokerLive)),
  FirstRunSetupLive,
)
