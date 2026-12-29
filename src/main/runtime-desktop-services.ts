import type * as SqlClient from 'effect/sql/SqlClient'
import { Effect, Layer } from 'effect'
import { FirstRunSetupLive } from './adapters/first-run/first-run-setup-live'
import { HostBrowserDirectoryLive } from './adapters/host-browser/host-browser-directory-live'
import {
  makeHostBrowserPreviewAutomation,
  makeHostHeadlessBrowserService,
} from './adapters/host-browser/host-browser-preview-automation-live'
import { NodePtyTerminalServiceLive } from './adapters/node-pty-terminal-service'
import { makeOfflineDesktopCleanupExecutor } from './adapters/offline-desktop-cleanup'
import { SqliteDesktopFenceRepositoryLive } from './adapters/sqlite-desktop-fence-repository'
import { SqliteDesktopOwnerRepositoryLive } from './adapters/sqlite-desktop-owner-repository'
import { SqliteTerminalOwnershipJournalLive } from './adapters/sqlite-terminal-ownership-journal'
import { makeDesktopServiceBroker } from './application/desktop-service-broker'
import { DesktopFenceRepository } from './ports/desktop-fence-repository'
import { BrowserPreviewAutomationService } from './ports/browser-preview-automation-service'
import { HostHeadlessBrowser } from './ports/host-headless-browser'
import { DesktopOwnerRepository } from './ports/desktop-owner-repository'
import { DesktopServiceBroker } from './ports/desktop-service-broker'
import { PlatformServicesLive } from './platform/platform-services'
import { AppDatabaseLive } from './services/database-service'
import { SettingsService } from './services/settings-service'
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

/** The Host's one headless browser (ADR 0094), on its own settings and browser folder. */
export const HostHeadlessBrowserLive = Layer.effect(
  HostHeadlessBrowser,
  makeHostHeadlessBrowserService(),
).pipe(
  Layer.provide(
    Layer.mergeAll(
      SettingsService.Live,
      HostBrowserDirectoryLive.pipe(Layer.provide(PlatformServicesLive)),
      PlatformServicesLive,
    ),
  ),
)

/** The agent's browser tools (ADR 0094), on the Host's own broker and its headless browser. */
const HostBrowserPreviewAutomationLive = Layer.effect(
  BrowserPreviewAutomationService,
  Effect.map(makeHostBrowserPreviewAutomation(), BrowserPreviewAutomationService.of),
).pipe(Layer.provide(Layer.mergeAll(DesktopServiceBrokerLive, HostHeadlessBrowserLive)))

/**
 * The Session Host's desktop services. It owns terminals itself; the desktop app's browser tabs
 * stay in the window and are reached through the reverse bridge, and its own headless browser
 * serves the agent's browser tools when no app is connected. The first-run dialog's machine work
 * (finding Ollama, writing the sample project) runs here too.
 */
export const DesktopServicesLive = Layer.mergeAll(
  DesktopServiceBrokerLive,
  HostTerminalsLive,
  HostHeadlessBrowserLive,
  HostBrowserPreviewAutomationLive,
  FirstRunSetupLive,
)
