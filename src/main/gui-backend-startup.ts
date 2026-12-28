/**
 * The GUI's backend behind its window (A-F1, A-F2, maintainer decision 3): attach to or launch
 * the Session Host, hydrate Settings from it, start desktop services, then release the IPC gate.
 * The window is already open meanwhile, showing its skeleton.
 */
import type { GuiStartupStatus } from '@shared/types/gui-startup'
import { rendererWindows } from './app-windows'
import { invokeConfiguredHostUi } from './application/gui-session-command-router'
import { appLifecycle } from './desktop-shell/app-lifecycle'
import { appPaths } from './desktop-shell/app-paths'
import { isAutomationMode } from './desktop-ui'
import { env } from './env'
import { startErrorReporting } from './error-reporting'
import { startGuiAutoUpdater } from './gui-auto-updater'
import { releaseGuiBackendGate } from './gui-backend-gate'
import { dropPendingStartupHostWrites, makeStartupHostWrite } from './gui-startup-host-writes'
import type * as GuiRuntimeModule from './gui-runtime'
import { type GuiStartupProgress, GuiStartupRestartRequiredError } from './gui-startup-coordinator'
import { applyInstallerUpdateChannelIntent } from './installer-update-channel-intent'
import { awaitWithSignal } from './session-host/await-with-signal'
import {
  type GuiSessionHostLifecycle,
  prepareGuiSessionHostLifecycle,
} from './session-host/gui-session-host-lifecycle'
import { checkStaleSessionHost } from './session-host/gui-session-host-restart-entry'
import { setGuiSessionHostClient } from './session-host/gui-stale-session-host-state'
import type { StartupMark } from './startup-timing'
import type * as SettingsStore from './store/settings'
import type * as UsageStatisticsGuiModule from './usage-statistics/usage-statistics-gui'
import { userFacingErrorDetail } from './utils/describe-error'
import { scheduleVoiceModelDownload } from './voice/voice-model'

let sessionHostLifecycleOnce: GuiSessionHostLifecycle | null = null
/** Shared, so two attempts never prepare (and cut a legacy store over) twice. */
let sessionHostLifecyclePreparation: Promise<GuiSessionHostLifecycle> | null = null
let cleanupDesktopServicesOnce: (() => Promise<void>) | null = null

/** The Host lifecycle once a start prepared it; quit stops it. */
export function guiSessionHostLifecycle() {
  return sessionHostLifecycleOnce
}

/** Releases desktop services once they started; quit runs it. */
export function guiDesktopServicesCleanup() {
  return cleanupDesktopServicesOnce
}

export function clearGuiBackend() {
  sessionHostLifecycleOnce = null
  setGuiSessionHostClient(null)
  sessionHostLifecyclePreparation = null
  cleanupDesktopServicesOnce = null
}

async function updateHostSettings(
  patch: Parameters<typeof invokeConfiguredHostUi<'settings:update'>>[1][0],
) {
  const update = await invokeConfiguredHostUi('settings:update', [patch])
  if (!update.handled) throw new Error('Attached GUI lost its Session Host settings route.')
}

/**
 * The window's only writes to the Host as it starts. A stopping Host refuses both: each waits for
 * the next Host (`makeStartupHostWrite`) rather than being admitted, since a project path change
 * reconciles trusted extensions on the Host. The installer's channel stays in its file until made.
 */
async function writeStartupSettings() {
  await makeStartupHostWrite('installer Update channel', async () => {
    await applyInstallerUpdateChannelIntent(appPaths.userData(), (channel) =>
      updateHostSettings({ updateChannel: channel }),
    )
  })
  const automationProjectPath = isAutomationMode() ? env.OPENWAGGLE_AUTOMATION_PROJECT_PATH : null
  if (automationProjectPath) {
    const patch = { projectPath: automationProjectPath, recentProjects: [automationProjectPath] }
    await makeStartupHostWrite('automation project', () => updateHostSettings(patch))
  }
}

async function hydrateSettingsFromHost(settingsStore: typeof SettingsStore) {
  await writeStartupSettings()
  const settings = await invokeConfiguredHostUi('settings:get', [])
  if (!settings.handled) throw new Error('Attached GUI lost its Session Host settings route.')
  settingsStore.hydrateSettingsStoreFromHost(settings.result)
}

/**
 * Brings the backend up behind the window (A-F1, A-F2): attach to or launch the Session Host,
 * hydrate Settings from it, start desktop services, then release the IPC gate. The Host launch
 * starts first, so its own startup overlaps everything else in this process.
 */
export async function startGuiBackend(input: {
  readonly progress: GuiStartupProgress
  readonly signal: AbortSignal
  readonly onHostUnderway: () => void
  /** Settles once the Host process is launched or reached, or after a short bound. */
  readonly hostHeadStart: Promise<void>
  readonly startupMark: StartupMark
  readonly loadRuntime: () => Promise<typeof GuiRuntimeModule>
}) {
  const { startupMark } = input
  const { signal } = input
  sessionHostLifecyclePreparation ??= prepareGuiSessionHostLifecycle({
    userDataRoot: appPaths.userData(),
    clientVersion: appLifecycle.version(),
    startupMark,
    onUpgradePending: input.progress.updating,
    onUpgradeReleased: input.progress.updated,
    onHostUnderway: input.onHostUnderway,
  }).then(
    (lifecycle) => {
      sessionHostLifecycleOnce = lifecycle
      // Restart Session Host works from here on, even before the window attaches (ADR 0110).
      setGuiSessionHostClient(lifecycle.client)
      return lifecycle
    },
    (error: unknown) => {
      // A Retry prepares again.
      sessionHostLifecyclePreparation = null
      throw error
    },
  )
  const lifecycle = await sessionHostLifecyclePreparation
  signal.throwIfAborted()
  const hostStart = lifecycle.start(signal)
  // Unhandled until awaited below; a rejection is not lost meanwhile.
  hostStart.catch(() => undefined)
  // Loading this process's runtime keeps the thread busy, so the Host launch goes first.
  await input.hostHeadStart
  // Meanwhile this process prepares its own runtime, which the Host start does not need.
  const [runtimeModule, settingsStoreModule] = await Promise.all([
    input.loadRuntime(),
    import('./store/settings'),
  ])
  startupMark('startup-modules-imported')
  // The window's own composition root (A-F5): no Pi, MCP, agent kernel, SQLite or model runtime.
  await runtimeModule.initializeGuiRuntime()
  startupMark('gui-runtime-initialized')
  await hostStart
  let usageStatisticsModule: typeof UsageStatisticsGuiModule
  try {
    signal.throwIfAborted()
    // An aborted attempt stops waiting for a Host that does not answer, so a Retry can begin.
    await awaitWithSignal(hydrateSettingsFromHost(settingsStoreModule), signal)
    startupMark('settings-store-hydrated-from-host')
    usageStatisticsModule = await import('./usage-statistics/usage-statistics-gui')
    // The last point an aborted attempt can stop at: desktop services are not undone.
    signal.throwIfAborted()
  } catch (error) {
    // Its Retry makes any write this attempt left pending again.
    dropPendingStartupHostWrites()
    // Detach, so a Retry attaches once more instead of beside this attachment.
    await lifecycle.stop().catch(() => undefined)
    throw error
  }
  // Settings decide whether errors are reported; the window's switch did not wait (A-F16).
  void startErrorReporting('gui')
  usageStatisticsModule.startGuiUsageStatistics()

  // Desktop services start without the login-shell probe: terminals, project actions and git
  // wait for `desktopShellEnvironmentReady()` before they start a process (A-F7).
  if (!cleanupDesktopServicesOnce) {
    const { startAppGuiDesktopServices } = await import('./gui-desktop-services')
    try {
      cleanupDesktopServicesOnce = await startAppGuiDesktopServices({
        client: lifecycle.client,
        runEffect: runtimeModule.runGuiEffect,
        disposeRuntime: runtimeModule.disposeGuiRuntime,
      })
    } catch (error) {
      // Its cleanup already disposed this process's runtime: only a new process can retry.
      throw new GuiStartupRestartRequiredError(error)
    }
  }
  startupMark('desktop-native-ownership-reconciled')
  releaseGuiBackendGate()
  startupMark('gui-backend-ready')
  // After the window is up, never on its way: whether the Host it attached to is stale (ADR 0110).
  checkStaleSessionHost()
  if (!isAutomationMode()) void startGuiAutoUpdater()
  // After the window's backend is up, never on its way (#464).
  scheduleVoiceModelDownload()
}

export function publishStartupStatus(startupMark: StartupMark, status: GuiStartupStatus) {
  startupMark(`startup-status-${status.state}`)
  for (const window of rendererWindows()) {
    window.webContents.send('app:startup-status-changed', status)
  }
}

export function describeStartupFailure(error: unknown) {
  const failure = error instanceof GuiStartupRestartRequiredError ? error.failure : error
  return userFacingErrorDetail(failure instanceof Error ? failure.message : String(failure))
}
