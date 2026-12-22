import { flushCliOutput } from './cli-output-flush'
import { shellEnvironmentCacheFile } from './desktop-shell-environment-cache'
import { installDesktopShellEnvironment } from './desktop-shell-environment-process'
import type { StartedDesktopShellEnvironment } from './desktop-shell-environment-start'
import { takeShellEnvironmentRefreshedSince } from './env'
import { appLifecycle } from './host-shell/app-lifecycle'
import { appPaths } from './host-shell/app-paths'
import {
  SERVICE_HOST_DRAIN_RESTART_EXIT_CODE,
  SERVICE_HOST_PROFILE_OWNED_EXIT_CODE,
  SESSION_HOST_SERVICE_SWITCH,
} from './host-main-file'
import { applyInstallerUpdateChannelIntent } from './installer-update-channel-intent'
import { createLogger, drainFileLogger, initFileLogger, SESSION_HOST_LOG_FILE_STEM } from './logger'
import { withLegacySessionWriterFence } from './session-host/legacy-session-writer-fence'
import {
  type LocalSessionHostPaths,
  prepareLocalSessionHostPaths,
  resolveLocalSessionHostPaths,
  rotateLocalSessionHostEndpoint,
} from './session-host/local-session-paths'
import { stopUnawaited, watchUnadoptableSessionHostEndpoint } from './session-host-endpoint-watch'
import { createStartupMark } from './startup-timing'
import {
  configureUsageStatisticsHostRecorder,
  flushUsageStatistics,
} from './usage-statistics/usage-statistics-recorder'
import { describeError } from './utils/describe-error'

/**
 * What runs a Session Host, whichever process it is (ADR 0090): Electron's app for the Host the
 * desktop app starts today (`session-host-cli-entry.ts`), Node for the standalone Host
 * (`host-main.ts`). Each binds the Host shell first and passes how it exits, how a quit reaches
 * it and how it reports errors.
 */
export interface SessionHostProcessShell {
  readonly exit: (code: number) => void
  /** Runs `onQuit` on each quit signal, holding the process until the Host exits; returns its removal. */
  readonly onQuitSignal: (onQuit: () => void) => () => void
  readonly errorReporting: {
    /** Starts once Settings have loaded; never throws. */
    readonly start: () => void
    readonly reportStartupFailure: (error: unknown) => void
    readonly flush: () => Promise<void>
  }
}

const FAILURE_EXIT_CODE = 1
const logger = createLogger('session-host-cli')
const startupMark = createStartupMark('session-host/startup')
const ORPHAN_HOST_GRACE_MS = 10_000
/** How long a quit signal waits for the Host to stop and be disposed before it exits anyway. */
export const SESSION_HOST_QUIT_HOLD_MS = 30_000
/** How long that exit waits for the log file to be written, so its reason is not lost. */
export const SESSION_HOST_QUIT_LOG_DRAIN_MS = 2_000

/**
 * Clients in separate processes (the app, a CLI, an MCP session tool) can each launch a Host when
 * they find it stopped. The Host that owns the profile serves all of them; a Host that finds it
 * owned has nothing to start, and its exit is no crash.
 */
async function acquireOwnershipUnlessHeld(databasePath: string) {
  // Loaded here, not at module load: the desktop window's entry graph reaches this module.
  const ownership = await import('./session-host/session-host-ownership')
  try {
    return await ownership.acquireSessionHostOwnership(databasePath)
  } catch (error) {
    if (ownership.isSessionHostOwnershipHeld(error)) return null
    throw error
  }
}

/**
 * The Host hydrates its own login-shell environment (PATH, SSH agent, locale), the same bounded
 * way the desktop app does, instead of inheriting one the launching GUI waited for (A-F1/A-F7).
 * It never waits for it to serve: the last result applies at once from the profile's cache and
 * the probe refreshes it meanwhile (or, for a Host the desktop app launched, the app's own probe,
 * so a launch runs one login shell, not two; only the app writes the cache), and Runs, agent tools, git and stdio MCP servers wait for
 * `desktopShellEnvironmentReady()` before they start a process. Settles when the probe has run.
 */
export function hydrateSessionHostShellEnvironment(
  start: () => StartedDesktopShellEnvironment = () => {
    const refreshedElsewhereSince = takeShellEnvironmentRefreshedSince()
    return installDesktopShellEnvironment({
      cacheFile: shellEnvironmentCacheFile(appPaths.userData()),
      // A Host may be started from a terminal: its PATH must not become every launch's.
      writeCache: false,
      ...(refreshedElsewhereSince === undefined ? {} : { refreshedElsewhereSince }),
    })
  },
) {
  return Promise.resolve()
    .then(() => start().refreshed)
    .catch((error: unknown) => {
      logger.warn('The Session Host could not read the login-shell environment', {
        error: describeError(error),
      })
    })
}

/** Exits with the log written, or once a disk that does not answer has had its short chance. */
function exitAfterLogDrain(shell: SessionHostProcessShell) {
  let exited = false
  const exit = () => {
    if (exited) return
    exited = true
    shell.exit(FAILURE_EXIT_CODE)
  }
  setTimeout(exit, SESSION_HOST_QUIT_LOG_DRAIN_MS)
  void drainFileLogger()
    .catch(() => undefined)
    .finally(exit)
}

/**
 * A quit signal (Electron's quit, SIGTERM or SIGINT on Node) would end the Host at once: the MCP
 * pool would not close, and a stdio server that ignores SIGTERM would outlive it (its SIGKILL is
 * due 2 s later). The quit is held and the Host stopped instead; its disposal closes the pool and
 * kills what is still in its SIGTERM grace, then the Host exits through `shell.exit`.
 */
export function holdSessionHostQuit(
  shell: SessionHostProcessShell,
  stop: () => Promise<void> | void,
) {
  let deadline: ReturnType<typeof setTimeout> | undefined
  const stopHoldingQuit = shell.onQuitSignal(() => {
    stopUnawaited(stop)
    // A stop that waits on something that never answers, such as a keychain prompt nobody
    // sees, must not keep the Host from exiting: the hold ends after a bounded time.
    deadline ??= setTimeout(() => {
      logger.error('Session Host did not stop in time after a quit signal; exiting', {
        holdMs: SESSION_HOST_QUIT_HOLD_MS,
      })
      exitAfterLogDrain(shell)
    }, SESSION_HOST_QUIT_HOLD_MS)
  })
  return () => {
    clearTimeout(deadline)
    stopHoldingQuit()
  }
}

/**
 * The shells of the agent's tools lead process groups of their own, which a Host killed with
 * SIGKILL leaves running; the Host that owns the profile next kills the ones it finds recorded.
 */
async function takeOverToolProcessGroups() {
  // Loaded here, not at module load: the desktop window's entry graph reaches this module.
  const groups = await import('./adapters/tool-process-groups/tool-process-group-host')
  await groups.takeOverToolProcessGroups(appPaths.userData())
}

/** Rotates the endpoint and moves a legacy store into place, under its writer fence if needed. */
async function prepareSessionHostStore(preparedPaths: LocalSessionHostPaths) {
  const paths = await rotateLocalSessionHostEndpoint(preparedPaths)
  const cutoverPaths = {
    sourceDatabasePath: paths.legacyDatabasePath,
    targetDatabasePath: paths.databasePath,
    recoveryDatabasePath: paths.recoveryDatabasePath,
  }
  // The cutover opens SQLite; loaded here so the window's entry graph never reaches it (A-F5).
  const store = await import('./session-host/session-host-cutover')
  const cutover = () => store.runSessionHostCutover(cutoverPaths)
  if (
    (await store.sessionHostTargetExists(cutoverPaths)) ||
    !(await store.sessionHostSourceExists(cutoverPaths))
  ) {
    await cutover()
  } else {
    await withLegacySessionWriterFence(cutover)
  }
  return paths
}

/** What the Host starts with, imported once this process owns the profile. */
function importSessionHostStartup() {
  return Promise.all([
    import('./runtime'),
    import('./store/settings'),
    import('./session-host/session-host-bootstrap'),
  ])
}

/**
 * Runs the Session Host until it stops: its log file, the profile's ownership, the store's
 * cutover, the runtime and Settings, then serving clients until a stop, a quit or an orphan
 * timeout. A Host that finds the profile owned exits with 0, or a service Host with
 * `SERVICE_HOST_PROFILE_OWNED_EXIT_CODE` so its service manager tries again; one that fails
 * exits with 1.
 */
export function runSessionHost(shell: SessionHostProcessShell) {
  return Promise.resolve()
    .then(async () => {
      // The detached Host's console is not attached to anything, so without its own file every
      // failure it recovers from, including a turn that could not be saved, is lost (ADR 0037).
      // Awaited so startup diagnostics are written; initialization failures are reported, not thrown.
      await initFileLogger(appPaths.logs(), SESSION_HOST_LOG_FILE_STEM)
      startupMark('host-file-logger-ready') // Its uptime dates the process start.
      const preparedPaths = await prepareLocalSessionHostPaths(
        resolveLocalSessionHostPaths({ userDataRoot: appPaths.userData() }),
      )
      const ownership = await acquireOwnershipUnlessHeld(preparedPaths.databasePath)
      startupMark('host-ownership-settled')
      if (!ownership) {
        logger.info('Another Session Host owns this profile; exiting without starting')
        await drainFileLogger()
        await flushCliOutput()
        shell.exit(
          appLifecycle.commandLine.hasSwitch(SESSION_HOST_SERVICE_SWITCH)
            ? SERVICE_HOST_PROFILE_OWNED_EXIT_CODE
            : 0,
        )
        return
      }
      // Started once this Host owns the profile, so a Host that exits at once leaves no probe.
      const shellEnvironment = hydrateSessionHostShellEnvironment()
      let exitCode = 0
      try {
        // Before any Run: what a Host that died mid-call left running is this Host's to kill.
        await takeOverToolProcessGroups()
        startupMark('host-tool-process-groups-settled')
        const paths = await prepareSessionHostStore(preparedPaths)
        startupMark('host-cutover-settled')
        const [runtime, settings, { startAppSessionHost }] = await importSessionHostStartup()
        let releaseQuitHold: () => void = () => undefined
        try {
          await runtime.initializeAppRuntime()
          await settings.initializeSettingsStore()
          startupMark('host-settings-initialized')
          // Settings decide whether errors are reported, so reporting starts once they load.
          shell.errorReporting.start()
          await applyInstallerUpdateChannelIntent(appPaths.userData(), (channel) =>
            settings.updateSettingsDurably({ updateChannel: channel }),
          )
          // The Session Host is the only process that sends Usage statistics.
          configureUsageStatisticsHostRecorder({
            userDataDirectory: appPaths.userData(),
            appVersion: appLifecycle.version(),
          })
          // Loaded here so the desktop window's static startup graph never pulls it in, and run
          // before Host services start so the default model resolves userData and never lets
          // transformers.js write inside app.asar (#690).
          const { configureSessionEmbeddingModel } = await import('./session-embedding-model-setup')
          configureSessionEmbeddingModel()
          // Not awaited: the Host listens first, and what needs the user's tools waits on its own.
          void shellEnvironment.then(() => startupMark('host-shell-environment-installed'))
          const host = await startAppSessionHost({
            paths,
            startupMark,
            externalOwnership: ownership,
            runEffect: runtime.runAppEffect,
            startOwnedServices: async () => {
              const { createDiscoveredSessionWithLifecycle } =
                await import('./application/pi-session-discovery-lifecycle')
              await runtime.startSessionHostOwnedServices({
                createDiscoveredSession: createDiscoveredSessionWithLifecycle,
              })
            },
            startServicesAfterListening: runtime.startSessionHostServicesAfterListening,
            stopOwnedServices: runtime.stopSessionHostOwnedServices,
          })
          const orphanTimer = setTimeout(() => {
            // Once an authenticated client adopts this Host, normal idle grace owns its lifetime.
            if (!host.liveness.hasAcceptedClient() && host.liveness.ownerCount() === 0) {
              stopUnawaited(() => host.stop())
            }
          }, ORPHAN_HOST_GRACE_MS)
          const stopWatchingEndpoint = watchUnadoptableSessionHostEndpoint({
            endpoint: paths.endpoint,
            endpointDirectory: paths.endpointDirectory,
            stop: () => host.stop(),
          })
          // Held until the runtime is disposed, so a second signal cannot cut that short.
          releaseQuitHold = holdSessionHostQuit(shell, () => host.stop())
          try {
            await host.waitUntilStopped()
            if (appLifecycle.commandLine.hasSwitch(SESSION_HOST_SERVICE_SWITCH)) {
              const drainReason = host.liveness.drainReason()
              if (drainReason === 'recovery' || drainReason === 'upgrade') {
                exitCode = SERVICE_HOST_DRAIN_RESTART_EXIT_CODE
              }
            }
          } finally {
            clearTimeout(orphanTimer)
            stopWatchingEndpoint()
          }
        } finally {
          await flushUsageStatistics()
          await runtime.disposeAppRuntime()
          releaseQuitHold()
        }
      } finally {
        await ownership.release()
      }
      await drainFileLogger()
      await flushCliOutput()
      await shell.errorReporting.flush()
      shell.exit(exitCode)
    })
    .catch(async (error: unknown) => {
      // The detached Host's stderr reaches nothing; the Host log is where this can be found.
      logger.error('Session Host stopped on an unrecoverable error', {
        error: describeError(error),
      })
      shell.errorReporting.reportStartupFailure(error) // the bounded flush below waits for it
      process.stderr.write(`error: ${error instanceof Error ? error.message : String(error)}\n`)
      await drainFileLogger().catch(() => undefined)
      await flushCliOutput().catch(() => undefined)
      await shell.errorReporting.flush()
      shell.exit(FAILURE_EXIT_CODE)
    })
}
