// Must be first: renames dev builds before any module reads app userData.
import './apply-build-identity'
import './restore-host-temporary-directory' // before any module caches a temp path
import './install-node-platform-services' // before any module runs a platform effect
import './apply-pi-package-directory' // before any Pi module reads its package.json
import './desktop-shell/host-shell-electron' // before any module reads the Host shell (ADR 0090)
import { MAC_DEV_DOCK_ICON_FILE } from '@shared/build-identity-runtime'
import * as Effect from 'effect/Effect'
import { shellProxy } from './desktop-shell/shell-proxy'
import { applyPiNetworkProxy } from './adapters/network-proxy/network-proxy-module'
import { followAppearanceSetting, showSavedAppearance } from './app-appearance'
import { registerAppQuitCleanup } from './app-quit-cleanup'
import { readInlineVisualizationSource } from './application/inline-visualization-source-service'
import { applicationCliArguments } from './application-cli-arguments'
import { quitAutomationSecondInstance } from './automation-second-instance'
import { registerApplicationProtocols } from './application-protocols'
import { installDesktopNotificationPresenter } from './desktop-notification-presenter'
import { shellEnvironmentCacheFile } from './desktop-shell-environment-cache'
import { installDesktopShellEnvironment } from './desktop-shell-environment-process'
import { appLifecycle } from './desktop-shell/app-lifecycle'
import { appPaths } from './desktop-shell/app-paths'
import { systemIntegration } from './desktop-shell/system-integration'
import { webSecurity } from './desktop-shell/web-security'
import { isAutomationMode } from './desktop-ui'
import { forwardDesktopAppReopenFromBackgroundProcess } from './desktop-app-reopen-forwarding'
import {
  configureDesktopUiAfterReady,
  joinDockAsDesktopApp,
  prepareDesktopUi,
} from './desktop-window-policy'
import { env } from './env'
import { openExternalFromRenderer as openLink } from './external-navigation'
import { describeError } from './error-description'
import { disposeGuiAutoUpdater, isGuiInstallingUpdate } from './gui-auto-updater'
import { holdGuiBackendGate } from './gui-backend-gate'
import {
  clearGuiBackend,
  describeStartupFailure,
  guiDesktopServicesCleanup,
  guiSessionHostLifecycle,
  publishStartupStatus,
  startGuiBackend,
} from './gui-backend-startup'
import { exitAfterBootstrapFailure, reportGuiStartupFailure } from './gui-bootstrap-failure'
import { createGuiStartupCoordinator, type GuiStartupCoordinator } from './gui-startup-coordinator'
import { openWindowThenRegisterIpc } from './gui-window-bootstrap'
import { createLogger, initFileLogger } from './logger'
import { createMainWindowLifecycle } from './main-window-lifecycle'
import { platformPath } from './platform/platform-services'
import { claimAppInstance } from './open-project-requests'
import {
  configureInlineVisualizationProcessIsolation,
  registerRendererScheme,
} from './renderer-protocol'
import { beginAppCliShimSetupWhen } from './services/cli-shim-startup'
import { setAppDatabaseAccessMode } from './services/database-access-mode'
import { configureAppStoragePaths } from './session-data'
import { hasSessionHostPrelaunch } from './session-host/session-host-prelaunch-handoff'
import { forwardSessionLinksFromBackgroundProcess } from './session-link-forwarding'
import { sessionLinkHost } from './session-link-host'
import { installSessionLinkProtocol } from './session-link-protocol'
import { requestOpenSessionLink } from './session-link-requests'
import { sessionPopOutQuitCancelled } from './session-pop-out-access'
import { createStartupMark } from './startup-timing'
import { startTopLevelCli, type TopLevelCliLaunch } from './top-level-cli-entry'

/** At most this long the window waits for the Host process to be launched or reached. */
const HOST_LAUNCH_HEAD_START_MAX_MS = 150

const importAgentHandlerModule = () => import('./ipc/agent-handler')
const importIpcHandlersModule = () => import('./ipc/handlers')
const importRuntimeModule = () => import('./gui-runtime')

type AgentHandlerModule = Awaited<ReturnType<typeof importAgentHandlerModule>>
type IpcHandlersModule = Awaited<ReturnType<typeof importIpcHandlersModule>>
type RuntimeModule = Awaited<ReturnType<typeof importRuntimeModule>>

configureInlineVisualizationProcessIsolation()
registerRendererScheme()

const path = platformPath()
const appIconPath = !appLifecycle.isPackaged()
  ? path.join(__dirname, '../../build/icon-dev.png')
  : path.join(process.resourcesPath, 'icon.png')
// Unpackaged builds have no bundle icon, so macOS takes their Dock icon at runtime; use the
// generated rounded-square macOS icon rather than the free-form window icon.
const devDockIconPath = path.join(__dirname, '../../build', MAC_DEV_DOCK_ICON_FILE)
const logger = createLogger('main/index')
let ipcHandlersRegistered = false
let cleanupTerminalsOnce: IpcHandlersModule['cleanupTerminals'] | null = null
let persistAllActiveRunsOnce: AgentHandlerModule['persistAllActiveRuns'] | null = null
let runtimeModulePromise: Promise<RuntimeModule> | null = null

const startupMark = createStartupMark('main/index')
const mainWindowLifecycle = createMainWindowLifecycle({ appIconPath, startupMark, openLink })

function getRuntimeModule() {
  runtimeModulePromise ??= importRuntimeModule()
  return runtimeModulePromise
}
async function registerIpcHandlersOnce(startup: GuiStartupCoordinator) {
  if (ipcHandlersRegistered) {
    logger.warn('Skipping duplicate IPC handler registration')
    return
  }

  const [ipcHandlersModule, agentHandlerModule, startupHandlerModule, popOut] = await Promise.all([
    importIpcHandlersModule(),
    importAgentHandlerModule(),
    import('./ipc/startup-handler'),
    import('./session-pop-out-startup'),
  ])

  ipcHandlersRegistered = true
  cleanupTerminalsOnce = ipcHandlersModule.cleanupTerminals
  persistAllActiveRunsOnce = agentHandlerModule.persistAllActiveRuns

  startupHandlerModule.registerStartupHandlers(startup)
  // Registered before the backend is ready; they wait at the backend gate until it is.
  ipcHandlersModule.registerAllIpcHandlers()
  popOut.startSessionPopOut({
    revealMainWindow: mainWindowLifecycle.reveal,
    appIconPath,
    openLink,
    parkFollowUpEditHolds: ipcHandlersModule.parkFollowUpEditHolds,
    releaseParkedFollowUpEditHolds: ipcHandlersModule.releaseParkedFollowUpEditHolds,
    handOverParkedFollowUpEditHolds: ipcHandlersModule.handOverParkedFollowUpEditHolds,
    windowPageCheck: ipcHandlersModule.windowPageCheck,
  })
}

async function persistActiveRunsBeforeQuit() {
  const [runtimeModule, agentHandlerModule] = await Promise.all([
    getRuntimeModule(),
    persistAllActiveRunsOnce ? Promise.resolve(null) : importAgentHandlerModule(),
  ])
  const resolved = persistAllActiveRunsOnce ?? agentHandlerModule?.persistAllActiveRuns ?? null
  if (!resolved) return

  await runtimeModule.runGuiEffect(resolved())
}

async function bootstrapServicesAndWindow() {
  startupMark('bootstrap-start')
  // The window opens in the saved Appearance (ADR 0105); it is read while the Host starts.
  const savedAppearance = showSavedAppearance(appPaths.userData())
  followAppearanceSetting(appPaths.userData())
  // Never awaited by startup: terminals, project actions and git wait for it themselves (A-F7).
  const shellEnvironment = installDesktopShellEnvironment({
    cacheFile: shellEnvironmentCacheFile(appPaths.userData()),
  })
  void shellEnvironment.refreshed.then(
    () => startupMark('desktop-shell-environment-refreshed'),
    (error: unknown) => {
      logger.warn('The login-shell environment could not be read', describeError(error))
    },
  )
  // The proxy follows the login shell's variables and Pi's `httpProxy` (ADR 0107).
  const applyNetworkProxy = () => applyPiNetworkProxy(shellProxy)
  void shellEnvironment.ready
    .then(applyNetworkProxy)
    .then(() => shellEnvironment.refreshed)
    .then(applyNetworkProxy)
    .catch((error: unknown) => {
      logger.warn('The network proxy could not be applied', describeError(error))
    })
  // The window has no database of its own; Settings come from the Host (A-F5).
  setAppDatabaseAccessMode('client-isolated')

  // Renderer requests wait here until the backend is ready (A-F2).
  holdGuiBackendGate()
  const hostUnderway = Promise.withResolvers<void>()
  // A Host the boot shim launched is under way already; the window need not wait for it.
  const hostHeadStart = hasSessionHostPrelaunch()
    ? Promise.resolve()
    : Promise.race([
        hostUnderway.promise,
        Effect.runPromise(Effect.sleep(HOST_LAUNCH_HEAD_START_MAX_MS)),
      ])
  const startup = createGuiStartupCoordinator({
    start: (progress, signal) =>
      startGuiBackend({
        progress,
        signal,
        onHostUnderway: hostUnderway.resolve,
        hostHeadStart,
        startupMark,
        loadRuntime: getRuntimeModule,
      }),
    publish: (status) => publishStartupStatus(startupMark, status),
    onFailure: reportGuiStartupFailure,
    describeFailure: describeStartupFailure,
    restart: () => {
      appLifecycle.relaunch()
      appLifecycle.quit()
    },
  })
  // The Host launch starts now, in parallel with the window (A-F1). Its process is spawned
  // before this one evaluates the IPC handlers and opens the window, which keep its thread busy;
  // a Host that takes longer to reach (an update hand-off) does not hold the window back.
  startup.run()
  await hostHeadStart
  startupMark('session-host-underway')
  await savedAppearance

  await openWindowThenRegisterIpc({
    registerProtocols: () =>
      registerApplicationProtocols({
        readInlineVisualizationSource: async (input) =>
          (await getRuntimeModule()).runGuiEffect(readInlineVisualizationSource(input)),
      }),
    createWindow: mainWindowLifecycle.openAtStartup,
    registerIpc: async () => {
      await getRuntimeModule()
      await registerIpcHandlersOnce(startup)
    },
    startupMark,
  })
}

function registerAppLifecycle() {
  appLifecycle
    .whenReady()
    .then(() => {
      systemIntegration.setAppUserModelId('com.openwaggle.app')
      configureDesktopUiAfterReady(devDockIconPath)
      installDesktopNotificationPresenter({ revealWindow: mainWindowLifecycle.reveal })

      // Initialize file logger now that app paths are available
      void initFileLogger(appPaths.logs())
      webSecurity.maintainCaches()

      // CLI recovery must remain available even if the Session Host or window cannot start.
      const cliSetup = beginAppCliShimSetupWhen(appLifecycle.isPackaged() && !isAutomationMode())

      void bootstrapServicesAndWindow().catch((error: unknown) =>
        exitAfterBootstrapFailure({
          error,
          cliSetup,
          cleanupDesktopServices: async () => guiDesktopServicesCleanup()?.(),
          exit: (code) => appLifecycle.exit(code),
        }),
      )

      appLifecycle.onActivate(mainWindowLifecycle.activate)
    })
    .catch((error: unknown) => {
      logger.error('App startup failed before ready', describeError(error))
    })

  appLifecycle.onWindowAllClosed(() => {
    // Session terminals outlive window closes; shells die in the quit shutdown.
    if (process.platform !== 'darwin') {
      appLifecycle.quit()
    }
  })

  registerAppQuitCleanup({
    disposeAutoUpdater: disposeGuiAutoUpdater,
    quitCancelled: sessionPopOutQuitCancelled,
    persistActiveRuns: persistActiveRunsBeforeQuit,
    cleanupTerminals: async () => {
      const cleanupDesktopServices = guiDesktopServicesCleanup()
      if (cleanupDesktopServices) await cleanupDesktopServices()
      else await cleanupTerminalsOnce?.()
    },
    disposeRuntime: async () => {
      try {
        // The installer cannot replace the app while its detached Host still runs (ADR 0047).
        await guiSessionHostLifecycle()?.stop({
          releaseHostForUpdate: isGuiInstallingUpdate(),
        })
      } finally {
        try {
          await (await getRuntimeModule()).disposeGuiRuntime()
        } finally {
          clearGuiBackend()
        }
      }
    },
  })
}

function startApp(launch: Extract<TopLevelCliLaunch, { readonly kind: 'gui' }>) {
  configureAppStoragePaths(env.OPENWAGGLE_USER_DATA_DIR, appPaths, {
    profileFolders: 'best-effort',
  })
  prepareDesktopUi()

  const singleInstance = env.OPENWAGGLE_DISABLE_SINGLE_INSTANCE !== '1'
  const instance = {
    host: systemIntegration,
    ...launch,
    singleInstance,
    revealWindow: mainWindowLifecycle.reveal,
  }
  if (claimAppInstance(instance) === 'secondary') {
    logger.warn('Another OpenWaggle instance is already running; quitting this instance')
    if (env.OPENWAGGLE_AUTOMATION === '1') quitAutomationSecondInstance()
    else appLifecycle.quit()
    return
  }
  joinDockAsDesktopApp()

  installSessionLinkProtocol({
    host: sessionLinkHost(),
    automation: isAutomationMode(),
    openLink: (url) => {
      if (requestOpenSessionLink(url)) mainWindowLifecycle.reveal()
    },
  })
  registerAppLifecycle()
}

const cliArguments = applicationCliArguments(process.argv, {
  isPackaged: appLifecycle.isPackaged(),
})

const launch = startTopLevelCli(cliArguments)
if (launch.kind === 'gui') startApp(launch)
else {
  forwardSessionLinksFromBackgroundProcess(sessionLinkHost())
  forwardDesktopAppReopenFromBackgroundProcess()
}
