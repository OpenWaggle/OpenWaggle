import * as NodeServices from '@effect/platform-node/NodeServices'
import type * as SqlClient from 'effect/sql/SqlClient'
import { Effect, Layer } from 'effect'
import { makeHeadlessBrowserPreviewAutomationService } from './adapters/host-browser/headless-browser-preview-automation-service'
import { HostBrowserDirectoryLive } from './adapters/host-browser/host-browser-directory-live'
import { makeHostBrowserInstallForHost } from './adapters/host-browser/host-browser-install-live'
import {
  currentHostBrowserProcess,
  launchHostHeadlessBrowser,
} from './adapters/host-browser/host-headless-browser-launch'
import { NodePtyTerminalServiceLive } from './adapters/node-pty-terminal-service'
import { makeOfflineDesktopCleanupExecutor } from './adapters/offline-desktop-cleanup'
import { makeRemoteBrowserPreviewAutomationService } from './adapters/remote-browser-preview-automation-service'
import { makeRoutedBrowserPreviewAutomationService } from './adapters/routed-browser-preview-automation-service'
import { SqliteDesktopFenceRepositoryLive } from './adapters/sqlite-desktop-fence-repository'
import { SqliteDesktopOwnerRepositoryLive } from './adapters/sqlite-desktop-owner-repository'
import { SqliteTerminalOwnershipJournalLive } from './adapters/sqlite-terminal-ownership-journal'
import { makeDesktopServiceBroker } from './application/desktop-service-broker'
import { DesktopFenceRepository } from './ports/desktop-fence-repository'
import { BrowserPreviewAutomationService } from './ports/browser-preview-automation-service'
import { DesktopOwnerRepository } from './ports/desktop-owner-repository'
import { DesktopServiceBroker } from './ports/desktop-service-broker'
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

/**
 * The agent's browser tools (ADR 0085): the desktop app's browser tabs through the reverse bridge
 * while an app is connected, the Host's own headless browser otherwise.
 */
const HostBrowserPreviewAutomationLive = Layer.effect(
  BrowserPreviewAutomationService,
  Effect.gen(function* () {
    const broker = yield* DesktopServiceBroker
    const headless = makeHeadlessBrowserPreviewAutomationService({
      install: yield* makeHostBrowserInstallForHost,
      settings: yield* SettingsService,
      launch: (executablePath) =>
        launchHostHeadlessBrowser({ executablePath, host: currentHostBrowserProcess() }),
    })
    yield* Effect.addFinalizer(() => headless.close())
    return BrowserPreviewAutomationService.of(
      makeRoutedBrowserPreviewAutomationService({
        desktopAttached: broker.desktopAttached,
        desktop: makeRemoteBrowserPreviewAutomationService(broker),
        headless: headless.service,
      }),
    )
  }),
).pipe(
  Layer.provide(
    Layer.mergeAll(
      DesktopServiceBrokerLive,
      SettingsService.Live,
      HostBrowserDirectoryLive.pipe(Layer.provide(NodeServices.layer)),
      NodeServices.layer,
    ),
  ),
)

/**
 * The Session Host's desktop services. It owns terminals itself; the desktop app's browser tabs
 * stay in the window and are reached through the reverse bridge, and its own headless browser
 * serves the agent's browser tools when no app is connected.
 */
export const DesktopServicesLive = Layer.mergeAll(
  DesktopServiceBrokerLive,
  HostTerminalsLive,
  HostBrowserPreviewAutomationLive,
)
