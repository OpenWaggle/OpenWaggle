import { desktopShellEnvironmentRefreshStartedAt } from '../desktop-shell-environment-process'
import { launchHeadlessBackgroundProcess } from '../headless-background-process'
import { appLifecycle } from '../host-shell/app-lifecycle'
import { appPaths } from '../host-shell/app-paths'
import { childScriptRuntime } from '../host-shell/child-runtime'
import { env, getSessionHostChildEnv } from '../env'
import { withFileSystem } from '../platform/platform-file-errors'
import { startupTimingsRequested } from '../startup-timing'
import { awaitWithSignal } from './await-with-signal'
import { type HostLaunchClaims, hostLaunchClaims } from './host-launch-claim'
import { canConnectToLocalSessionHost } from './local-session-host-connect-probe'
import { probeLocalSessionHost } from './local-session-client'
import {
  type LocalSessionClientConnectionInput,
  LocalSessionHostUpgradePendingError,
} from './local-session-client-connection'
import {
  LocalSessionHostUnavailableError,
  unavailableSocketCode,
} from './local-session-client-protocol-error'
import {
  isEndedLaunchFailure,
  type LaunchedSessionHost,
  type LocalSessionHostReadinessDependencies,
  waitForCompatibleHost,
  waitForCompatibleHostProbe,
} from './local-session-host-launch-readiness'
import { HOST_POLL_INTERVAL_MS, waitForCondition } from './local-session-host-polling'
import { refreshLocalSessionHostEndpoint } from './local-session-paths'
import {
  type SessionHostLogLevel,
  sessionHostChildEnvironmentFrom,
  sessionHostLaunch,
  appImageSessionHostLauncherPath,
  sessionHostLaunchCommand,
} from './session-host-launch-command'
import type { SessionHostOwnership } from './session-host-ownership'
import { makeSharedOperations } from './shared-operations'

export const HOST_TAKEOVER_TIMEOUT_MS = 15 * 60_000

/**
 * The least time the probe that closes a launch gets: the launched Host can answer the launch's
 * own wait as the takeover wait runs out, and a probe with no time left would fail it unasked.
 */
export const LAUNCHED_HOST_PROBE_FLOOR_MS = 5_000

export type { LaunchedSessionHost }

/**
 * How many launched Hosts may exit before they listen, within one call, before it gives up: a Host
 * that finds the profile owned exits at once and the call launches again once the owner is gone,
 * but one that fails to start every time must not be relaunched for the whole takeover wait.
 */
export const MAX_ENDED_HOST_LAUNCHES = 3

/**
 * The command that launches this app's Host. An AppImage's launcher is read from the app's
 * resources first, while the app's mount still exists.
 */
export async function currentSessionHostLaunchCommand() {
  const appImagePath = env.APPIMAGE
  const target = {
    platform: process.platform,
    isPackaged: appLifecycle.isPackaged(),
    appPath: appPaths.appRoot(),
    ...(appImagePath ? { appImagePath } : {}),
    // The standalone build's Node runs the Host itself; Electron, only as Node (ADR 0095).
    ...(childScriptRuntime.environment({}).ELECTRON_RUN_AS_NODE ? {} : { onNode: true }),
  }
  const launcherPath = appImageSessionHostLauncherPath(target)
  const appImageLauncher =
    launcherPath === undefined
      ? undefined
      : await withFileSystem((fs) => fs.readFileString(launcherPath))
  return sessionHostLaunchCommand({
    ...target,
    executablePath: process.execPath,
    ...(appImageLauncher === undefined ? {} : { appImageLauncher }),
  })
}

/**
 * The detached Host outlives the client that starts it, so it must not retain the client's
 * client-scoped credentials or inherit Electron's Node-compatibility switch. Provider and shell
 * environment must survive because this process owns Pi Runs after the launching client exits.
 */
export function sessionHostChildEnvironment(input: {
  readonly safeEnvironment?: Readonly<Record<string, string | undefined>>
  readonly userDataRoot: string
  readonly logLevel?: SessionHostLogLevel
  /** The launching GUI measures its startup, so the Host marks its own too. */
  readonly startupTimings?: boolean
  readonly shellEnvironmentRefreshedSince?: number
}) {
  return sessionHostChildEnvironmentFrom({
    ...input,
    safeEnvironment: input.safeEnvironment ?? getSessionHostChildEnv(),
  })
}

/** Whether this process (the desktop app) refreshes the login-shell cache the Host can wait for. */
function shellEnvironmentRefresh() {
  const since = desktopShellEnvironmentRefreshStartedAt()
  return since === null ? {} : { shellEnvironmentRefreshedSince: since }
}

export interface LocalSessionHostLauncherDependencies extends LocalSessionHostReadinessDependencies {
  readonly tryAcquireOwnership: (databasePath: string) => Promise<SessionHostOwnership | null>
  /**
   * Starts a Host process. The handle says whether that process has already exited; a launch that
   * cannot follow its process (Windows, through the PowerShell helper) returns nothing or a handle
   * that never ends, and the wait for it to listen then runs to its deadline.
   */
  readonly launch: () => LaunchedSessionHost | undefined | Promise<LaunchedSessionHost | undefined>
  /** Another client's launch in progress; without it every client judges by ownership alone. */
  readonly launchClaims?: HostLaunchClaims
}

export function isLocalSessionHostUnavailable(error: unknown) {
  return unavailableSocketCode(error) !== null
}

/** The real socket, probe, ownership lock, launch and clock. */
export const defaultLocalSessionHostLauncherDependencies: LocalSessionHostLauncherDependencies = {
  canConnect: canConnectToLocalSessionHost,
  probe: probeLocalSessionHost,
  tryAcquireOwnership: async (databasePath) => {
    // Its SQLite lock loads only when no Host answers, never on the window's entry graph.
    const ownership = await import('./session-host-ownership')
    try {
      return await ownership.acquireSessionHostOwnership(databasePath, { timeoutMs: 0 })
    } catch (error) {
      if (ownership.isSessionHostOwnershipHeld(error)) return null
      throw error
    }
  },
  launch: async () =>
    launchHeadlessBackgroundProcess(
      sessionHostLaunch(
        await currentSessionHostLaunchCommand(),
        sessionHostChildEnvironment({
          userDataRoot: appPaths.userData(),
          ...(env.OPENWAGGLE_LOG_LEVEL ? { logLevel: env.OPENWAGGLE_LOG_LEVEL } : {}),
          startupTimings: startupTimingsRequested(),
          ...shellEnvironmentRefresh(),
        }),
      ),
    ),
  now: Date.now,
  wait: (milliseconds, signal) =>
    new Promise((resolve, reject) => {
      signal?.throwIfAborted()
      const abort = () => {
        clearTimeout(timer)
        reject(signal?.reason)
      }
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', abort)
        resolve()
      }, milliseconds)
      signal?.addEventListener('abort', abort, { once: true })
    }),
  refreshPaths: refreshLocalSessionHostEndpoint,
  launchClaims: hostLaunchClaims,
}

/** Waits until the Host at `endpoint` stops listening; false once `timeoutMs` passed first. */
export async function waitForLocalSessionHostRelease(
  endpoint: string,
  options: { readonly timeoutMs?: number; readonly signal?: AbortSignal } = {},
  dependencies: LocalSessionHostLauncherDependencies = defaultLocalSessionHostLauncherDependencies,
) {
  const { signal } = options
  return waitForCondition({
    timeoutMs: options.timeoutMs ?? HOST_TAKEOVER_TIMEOUT_MS,
    condition: async () => !(await dependencies.canConnect(endpoint, signal)),
    dependencies,
    ...(signal ? { signal } : {}),
  })
}

/** Whether another live process claimed a launch of this profile's Host (`host-launch-claim.ts`). */
async function launchingElsewhere(
  input: LocalSessionClientConnectionInput,
  dependencies: LocalSessionHostLauncherDependencies,
) {
  const claims = dependencies.launchClaims
  if (!claims) return false
  return awaitWithSignal(claims.launchingElsewhere(input.paths.stateRoot), input.signal)
}

async function waitForLocalSessionHostAuthority(
  input: LocalSessionClientConnectionInput & {
    readonly onUpgradePending?: () => void
    readonly onUpgradeReleased?: () => void
  },
  timeoutMs: number,
  dependencies: LocalSessionHostLauncherDependencies,
) {
  let upgradePendingError: LocalSessionHostUpgradePendingError | null = null
  /** The last disconnect of a Host that accepted a connection but never finished a probe. */
  let lastFailure: { readonly error: unknown } | undefined
  /** Past an update hand-off this call waited for, the caller's start goes on. */
  const released = () => {
    if (upgradePendingError) input.onUpgradeReleased?.()
  }
  const deadline = dependencies.now() + timeoutMs
  while (dependencies.now() < deadline) {
    input.signal?.throwIfAborted()
    const paths = await awaitWithSignal(dependencies.refreshPaths(input.paths), input.signal)
    if (
      await awaitWithSignal(dependencies.canConnect(paths.endpoint, input.signal), input.signal)
    ) {
      try {
        const negotiation = await awaitWithSignal(
          dependencies.probe({ ...input, paths }),
          input.signal,
        )
        released()
        return { status: 'connected' as const, negotiation }
      } catch (error) {
        if (error instanceof LocalSessionHostUpgradePendingError) {
          if (!upgradePendingError) input.onUpgradePending?.()
          upgradePendingError = error
        } else {
          // A Host that accepted the connection but went away before the probe handshake finished
          // (a disconnect verdict such as EPIPE, Sentry OPENWAGGLE-9) is a Host that is not
          // answering, exactly like one that never accepted: keep polling within the wait.
          if (!isLocalSessionHostUnavailable(error)) throw error
          lastFailure = { error }
        }
      }
      // An older executable may use a different ownership mechanism. Its authenticated listener
      // remains authoritative until it closes, even if this version's ownership file is available.
      await awaitWithSignal(dependencies.wait(HOST_POLL_INTERVAL_MS, input.signal), input.signal)
      continue
    }
    // Free so far, but another client launched a Host that has not taken the profile yet: its
    // socket is waited for, as an owner's is, instead of launching a second Host that would exit.
    if (await launchingElsewhere(input, dependencies)) {
      await awaitWithSignal(dependencies.wait(HOST_POLL_INTERVAL_MS, input.signal), input.signal)
      continue
    }
    const ownership = await dependencies.tryAcquireOwnership(input.paths.databasePath)
    if (ownership) {
      await ownership.release()
      input.signal?.throwIfAborted()
      released()
      return { status: 'launch' as const }
    }
    await awaitWithSignal(dependencies.wait(HOST_POLL_INTERVAL_MS, input.signal), input.signal)
  }
  if (upgradePendingError) throw upgradePendingError
  if (lastFailure) throw lastFailure.error
  throw new LocalSessionHostUnavailableError('Timed out waiting for Local Session Host authority.')
}

/**
 * Every client that loses its Host looks for authority at once, and finds the ownership file free
 * until the Host one of them launched boots; each would launch its own Host, and all but one would
 * stop on ELOCKED. Clients in one process therefore share one launch per Host database.
 */
const sharedLaunches = makeSharedOperations()

export async function ensureLocalSessionHost(
  input: LocalSessionClientConnectionInput & {
    readonly takeoverTimeoutMs?: number
    /** Called once when the running Host is handing over to an update and this call waits. */
    readonly onUpgradePending?: () => void
    /** Called once that Host has handed over, before this call attaches or launches. */
    readonly onUpgradeReleased?: () => void
    /** Called once, just before this call launches a Host process. */
    readonly onLaunching?: () => void
    /** Called once this call has launched a Host process, before it waits for it to listen. */
    readonly onLaunched?: () => void
  },
  dependencies: LocalSessionHostLauncherDependencies = defaultLocalSessionHostLauncherDependencies,
) {
  const takeoverTimeoutMs = input.takeoverTimeoutMs ?? HOST_TAKEOVER_TIMEOUT_MS
  const deadline = dependencies.now() + takeoverTimeoutMs
  const remaining = () => Math.max(0, deadline - dependencies.now())
  let endedLaunches = 0
  while (true) {
    const authority = await waitForLocalSessionHostAuthority(input, remaining(), dependencies)
    if (authority.status === 'connected') return authority.negotiation
    try {
      await sharedLaunches(dependencies, input.paths.databasePath, input.signal, async (signal) => {
        // Claimed first, so a client that starts while this Host loads waits for it.
        const claim = await dependencies.launchClaims?.claim(input.paths.stateRoot)
        try {
          input.onLaunching?.()
          const launched = await dependencies.launch()
          input.onLaunched?.()
          signal.throwIfAborted()
          await waitForCompatibleHost({ ...input, signal }, remaining(), dependencies, launched)
        } finally {
          if (claim) await dependencies.launchClaims?.release(input.paths.stateRoot, claim)
        }
      })
    } catch (error) {
      // The Host it launched exited before it listened: look for authority again, which attaches
      // to whichever Host listens now or launches once the profile is free.
      if (!isEndedLaunchFailure(error)) throw error
      endedLaunches += 1
      if (endedLaunches >= MAX_ENDED_HOST_LAUNCHES || remaining() === 0) throw error
      continue
    }
    return waitForCompatibleHostProbe(
      input,
      Math.max(remaining(), LAUNCHED_HOST_PROBE_FLOOR_MS),
      dependencies,
    )
  }
}
