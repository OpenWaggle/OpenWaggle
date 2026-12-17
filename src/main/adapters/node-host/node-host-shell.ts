import { BUILD_CHANNEL, PRODUCT_NAME } from '@shared/build-identity-runtime'
import * as Effect from 'effect/Effect'
import { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner'
import { dropElectronRunAsNode, readLiveEnv } from '../../env'
import { desktopRelayHub } from '../../application/desktop-relay'
import { bindHostAppLifecycle } from '../../host-shell/app-lifecycle'
import { bindHostAppPaths } from '../../host-shell/app-paths'
import { bindHostChildScriptRuntime } from '../../host-shell/child-runtime'
import { bindHostDesktopUi } from '../../host-shell/desktop-ui'
import { bindHostErrorReporterSdk } from '../../host-shell/error-reporter-sdk'
import { bindHostInstanceLock } from '../../host-shell/instance-lock'
import { bindHostNetworkFetch } from '../../host-shell/network-fetch'
import { bindHostOsShell } from '../../host-shell/os-shell'
import { hostName } from '../platform/platform-info'
import { makeNodeBuildIdentity } from './node-build-identity'
import { makeNodeChildScriptRuntime } from './node-child-script-runtime'
import { makeNodeDesktopInstanceLock } from './node-desktop-instance-lock'
import { nodeExtensionEgressGuard } from './node-extension-egress-guard'
import { makeNodeHostDesktopUi } from './node-host-desktop-ui'
import { makeHostStateRootPaths } from './node-host-state-root'
import { readProcessStartTime } from './node-process-start-time'
import { makeNodeHostOsShell } from './node-host-trash'

/** `process.kill(pid, 0)` answers whether the process exists; EPERM means it does, as another user's. */
function isProcessAlive(pid: number) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error instanceof Error && 'code' in error && error.code === 'EPERM'
  }
}

/**
 * Binds every Host shell slot to its Node adapter (ADR 0090), before anything reads one: the Host
 * state root Electron would use, the build identity of the install root, the trash, child
 * scripts on this runtime, the extension egress guard, a desktop UI that asks the attached
 * desktop app over the desktop relay and otherwise prints links or refuses, and a lock file for the legacy writer fence. `mainDirectory` is the directory the Host bundle runs
 * from.
 */
export const bindNodeHostShell = (input: {
  readonly mainDirectory: string
  readonly argv: readonly string[]
  readonly homeDirectory: string
}) =>
  Effect.gen(function* () {
    // Electron read it as the process started; the processes the Host starts must not inherit it.
    dropElectronRunAsNode()
    const live = readLiveEnv()
    const platform = process.platform
    const paths = yield* makeHostStateRootPaths({
      platform,
      homeDirectory: input.homeDirectory,
      ...(live.OPENWAGGLE_USER_DATA_DIR ? { userDataOverride: live.OPENWAGGLE_USER_DATA_DIR } : {}),
      ...(live.XDG_CONFIG_HOME ? { xdgConfigHome: live.XDG_CONFIG_HOME } : {}),
      ...(live.APPDATA ? { appData: live.APPDATA } : {}),
      devProductName: BUILD_CHANNEL === 'dev' ? PRODUCT_NAME : null,
      mainDirectory: input.mainDirectory,
    })
    bindHostAppPaths(paths)
    bindHostAppLifecycle(
      yield* makeNodeBuildIdentity({ appRoot: paths.appRoot(), argv: input.argv }),
    )
    bindHostOsShell(
      yield* makeNodeHostOsShell({
        platform,
        homeDirectory: input.homeDirectory,
        ...(live.XDG_DATA_HOME ? { xdgDataHome: live.XDG_DATA_HOME } : {}),
        stateRoot: paths.userData(),
      }),
    )
    bindHostChildScriptRuntime(
      makeNodeChildScriptRuntime({
        executablePath: process.execPath,
        electronVersion: process.versions.electron,
      }),
    )
    bindHostNetworkFetch(nodeExtensionEgressGuard)
    bindHostErrorReporterSdk({
      start: async (input) =>
        (await import('./node-sentry-error-reporter')).startNodeSentryErrorReporter(input),
    })
    bindHostDesktopUi(
      makeNodeHostDesktopUi({
        writeStandardError: (text) => void process.stderr.write(text),
        relay: desktopRelayHub,
      }),
    )
    const spawner = yield* ChildProcessSpawner
    bindHostInstanceLock(
      yield* makeNodeDesktopInstanceLock({
        stateRoot: paths.userData(),
        platform,
        hostname: hostName(),
        pid: process.pid,
        isProcessAlive,
        now: Date.now,
        processStartedAt: (pid) =>
          readProcessStartTime({ platform, pid, now: Date.now }).pipe(
            Effect.provideService(ChildProcessSpawner, spawner),
          ),
      }),
    )
    return paths
  })
