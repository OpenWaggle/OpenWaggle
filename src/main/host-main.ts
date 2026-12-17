/**
 * The Session Host on Node (ADR 0090): the entry a standalone Host runs with Node 26, and that
 * Electron's binary runs in Node mode (`ELECTRON_RUN_AS_NODE=1`, Electron 45's Node 24). It binds
 * the Host shell to the Node adapters before any Host module reads a slot, then runs the same
 * Host as the desktop app's (`session-host-run.ts`). SIGINT and SIGTERM interrupt the main fiber:
 * the Host stops, its runtime and scopes close, and the process exits with the Host's own code.
 * Nothing here, and nothing it loads, reaches Electron, the desktop shell or the desktop UI
 * (`host-entry-graph.unit.test.ts`). The platform services are installed first, once for the
 * process, as in every main entry (ADR 0089), and the Host runs on them.
 */
import './install-node-platform-services'
import * as NodeRuntime from '@effect/platform-node/NodeRuntime'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as FileSystem from 'effect/FileSystem'
import { bindNodeHostShell } from './adapters/node-host/node-host-shell'
import { homeDirectory } from './adapters/platform/platform-info'
import { createLogger } from './logger'
import type { SessionHostProcessShell } from './session-host-run'
import { installHostProcessFailurePolicy } from './host-process-failure-policy'
import { createSessionHostQuitSignals } from './session-host-quit-signals'
import { describeError } from './utils/describe-error'
import { PlatformServicesLive } from './platform/platform-services'
import { configureSessionScratchNamespace } from './utils/session-scratch-directory'

const logger = createLogger('session-host-node')
const FAILURE_EXIT_CODE = 1
/** `node host-main.js <arguments>`: the Host's own arguments follow the runtime and the script. */
const HOST_ARGUMENTS_START = 2

// Before anything can throw: the Host logs a stray failure and serves on, as it did on Electron,
// whatever the Usage statistics setting.
installHostProcessFailurePolicy(
  {
    onUncaughtException: (listener) => void process.on('uncaughtException', listener),
    onUnhandledRejection: (listener) => void process.on('unhandledRejection', listener),
  },
  (message, cause) => logger.error(message, { error: describeError(cause) }),
)

/**
 * The Node Host reports through Sentry's Node SDK, bound with the Host shell
 * (`node-sentry-error-reporter.ts`), under the same Usage statistics gate as the desktop app.
 * Loaded once the slots are bound, as the rest of the Host is.
 */
const nodeErrorReporting: SessionHostProcessShell['errorReporting'] = {
  start: () => {
    void import('./error-reporting').then((reporting) =>
      reporting.startErrorReporting('session-host'),
    )
  },
  reportStartupFailure: (error) => {
    logger.error('Session Host startup failed', { error: describeError(error) })
    void import('./error-reporting').then((reporting) =>
      reporting.reportStartupFailure(error, 'session-host'),
    )
  },
  flush: async () => (await import('./error-reporting')).flushErrorReporting(),
}

/** The code the Host exited with; a failure before it ran exits with 1. */
let hostExitCode: number | undefined

const runHost = Effect.gen(function* () {
  const paths = yield* bindNodeHostShell({
    mainDirectory: __dirname,
    argv: process.argv.slice(HOST_ARGUMENTS_START),
    homeDirectory: homeDirectory(),
  })
  // What `configureAppStoragePaths` does for an Electron Host, without Chromium's profile.
  const fs = yield* FileSystem.FileSystem
  yield* fs.makeDirectory(paths.userData(), { recursive: true })
  configureSessionScratchNamespace(paths.userData())
  // Loaded once the slots are bound: Host modules read them as they load.
  const { runSessionHost } = yield* Effect.promise(() => import('./session-host-run'))
  const exited = yield* Deferred.make<number>()
  const quitSignals = createSessionHostQuitSignals()
  const shell: SessionHostProcessShell = {
    exit: (code) => {
      hostExitCode = code
      Deferred.doneUnsafe(exited, Exit.succeed(code))
    },
    onQuitSignal: quitSignals.onQuitSignal,
    errorReporting: nodeErrorReporting,
  }
  return yield* Effect.acquireUseRelease(
    Effect.sync(() => void runSessionHost(shell)),
    () => Deferred.await(exited),
    // Interrupted by a signal: the Host is asked to stop, now or once it registers its quit
    // handler if it is still starting, and the process waits for its exit.
    () =>
      Effect.gen(function* () {
        quitSignals.quit()
        yield* Deferred.await(exited)
      }),
  ).pipe(Effect.ensuring(Effect.sync(() => quitSignals.clear())))
})

NodeRuntime.runMain(runHost.pipe(Effect.provide(PlatformServicesLive)), {
  // A signal's exit waits for the Host's own code.
  teardown: (exit, onExit) => {
    onExit(hostExitCode ?? (Exit.isSuccess(exit) ? 0 : FAILURE_EXIT_CODE))
  },
})
