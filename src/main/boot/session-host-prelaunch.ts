/**
 * Launches the desktop app's Session Host from the boot shim, before the main bundle loads
 * (v1 performance plan, W11). The GUI's own Host launch waits until that bundle is read, compiled
 * and evaluated and Electron is ready, about 350-500 ms into a cold start, and the Host then needs
 * as long again to listen; started here, the Host's startup overlaps the GUI's instead of following
 * it. The GUI's Host startup takes the launched process (`session-host-prelaunch-handoff.ts`) and
 * waits for it rather than launching another.
 *
 * Only a start that would launch a Host anyway does it: a desktop-app launch on macOS or Linux
 * whose profile has no Host socket, and no legacy store that the GUI must first move under its
 * single-instance lock. Anything else (a socket left by a running or crashed Host, an update
 * hand-off, Windows named pipes) keeps the GUI's usual path. A Host launched for nothing, such as
 * for a second window that quits, stops itself after its orphan grace period.
 *
 * Like the rest of the shim it imports no OpenWaggle runtime: everything here is compiled on every
 * launch before the compile cache exists.
 */
import type { ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { type DetachedProcessLaunch, spawnDetachedProcess } from './detached-process'
import { buildNpmCompatiblePath } from '../environment-paths'
import type { BootEnvironment } from './boot-environment'
import { fillLinuxSessionBusAddress } from '../linux-session-bus-environment'
import { legacyDatabaseFileStateSync } from './legacy-database-file-state'
import {
  legacySessionDatabasePath,
  sessionHostDatabasePath,
  sessionHostLaunchClaimPath,
  sessionHostStateRoot,
  unixSessionHostEndpoint,
} from './session-host-layout'
import {
  type SessionHostLaunchSwitches,
  type SessionHostLogLevel,
  sessionHostChildEnvironmentFrom,
  sessionHostLaunch,
  appImageSessionHostLauncherPath,
  sessionHostLaunchCommand,
  sessionHostSafeEnvironment,
  startupTimingsRequestedBy,
} from '../session-host/session-host-launch-command'
import {
  recordSessionHostPrelaunch,
  type SessionHostPrelaunch,
} from '../session-host/session-host-prelaunch-record'

export type SessionHostPrelaunchSkipReason =
  | 'not-desktop-app'
  | 'windows-named-pipe'
  | 'relative-profile'
  | 'host-socket-present'
  | 'legacy-store-to-move'

export type SessionHostPrelaunchDecision =
  | { readonly kind: 'launch' }
  | { readonly kind: 'skip'; readonly reason: SessionHostPrelaunchSkipReason }

export interface SessionHostPrelaunchDecisionInput {
  readonly platform: NodeJS.Platform
  readonly desktopApp: boolean
  readonly userDataRoot: string
  /** The Host temp directory, where a profile whose socket path is too long has its socket. */
  readonly temporaryRoot: () => string
  readonly pathExists: (target: string) => boolean
  /**
   * Whether a legacy database holds a store to move, judged as the Host's cutover judges it
   * (`legacyDatabaseFileState`): an empty file holds nothing (#357), unless its `-wal` has frames.
   */
  readonly legacyStorePresent: (databasePath: string) => boolean
}

function skip(reason: SessionHostPrelaunchSkipReason) {
  const decision: SessionHostPrelaunchDecision = { kind: 'skip', reason }
  return decision
}

export function sessionHostPrelaunchDecision(input: SessionHostPrelaunchDecisionInput) {
  if (!input.desktopApp) {
    const decision: SessionHostPrelaunchDecision = skip('not-desktop-app')
    return decision
  }
  // The Windows endpoint is a named pipe whose name the Host rotates; the GUI reads it.
  if (input.platform === 'win32') {
    const decision: SessionHostPrelaunchDecision = skip('windows-named-pipe')
    return decision
  }
  if (!isAbsolute(input.userDataRoot)) {
    const decision: SessionHostPrelaunchDecision = skip('relative-profile')
    return decision
  }
  const { endpoint } = unixSessionHostEndpoint(input.userDataRoot, input.temporaryRoot)
  // A running Host, a Host handing over to an update, or a crashed Host's stale socket.
  if (input.pathExists(endpoint)) {
    const decision: SessionHostPrelaunchDecision = skip('host-socket-present')
    return decision
  }
  // The GUI moves a legacy store under its single-instance lock before any Host starts.
  if (
    !input.pathExists(sessionHostDatabasePath(input.userDataRoot)) &&
    input.legacyStorePresent(legacySessionDatabasePath(input.userDataRoot))
  ) {
    const decision: SessionHostPrelaunchDecision = skip('legacy-store-to-move')
    return decision
  }
  const decision: SessionHostPrelaunchDecision = { kind: 'launch' }
  return decision
}

/** The app identity and paths the prelaunch reads (`AppLifecycle`, `AppPaths`); paths work before `ready`. */
export interface SessionHostPrelaunchApp {
  readonly isPackaged: boolean
  readonly getAppPath: () => string
  readonly getPath: (name: 'userData') => string
  readonly commandLine: SessionHostLaunchSwitches
}

export interface SessionHostPrelaunchInput {
  readonly app: SessionHostPrelaunchApp
  readonly desktopApp: boolean
  readonly environment: Readonly<Record<string, string | undefined>>
  readonly platform: NodeJS.Platform
  readonly executablePath: string
  readonly homeDirectory: string
  readonly temporaryDirectory: () => string
  /** This user's id, for the Linux session bus under `/run/user/<uid>`. */
  readonly uid?: number
  readonly now?: () => number
  readonly pathExists?: (target: string) => boolean
  readonly legacyStorePresent?: (databasePath: string) => boolean
  /** Reads an AppImage's Session Host launcher from the app's resources. */
  readonly readLauncher?: (filePath: string) => string
  readonly spawn?: (launch: DetachedProcessLaunch) => ChildProcess
  readonly record?: (prelaunch: SessionHostPrelaunch) => void
  /** Claims the launch for this process in the Host state root; answers the claim's token. */
  readonly claimLaunch?: (stateRoot: string) => string
}

const readLauncherFile = (filePath: string) => readFileSync(filePath, 'utf8')

/**
 * Writes this process's id and a token of its own as the profile's launch claim, so a client that
 * starts while the Host loads waits for it (`session-host/host-launch-claim.ts`). The GUI releases
 * it with that token once it has waited for, or attached past, this Host.
 */
function claimLaunch(stateRoot: string) {
  const token = globalThis.crypto.randomUUID()
  mkdirSync(stateRoot, { recursive: true })
  // `<pid> <token>`, as `host-launch-claim.ts` writes and reads it. It holds no secret: the file's
  // mode is the umask's.
  writeFileSync(sessionHostLaunchClaimPath(stateRoot), `${String(process.pid)} ${token}\n`)
  return token
}

const LOG_LEVELS = new Set<string>(['debug', 'info', 'warn', 'error'])
const TEMPORARY_DIRECTORY_VARIABLES = ['TMPDIR', 'TMP', 'TEMP'] as const

function isLogLevel(value: string | undefined): value is SessionHostLogLevel {
  return value !== undefined && LOG_LEVELS.has(value)
}

/** The launch environment's variables this start reads. */
function launchEnvironment(input: SessionHostPrelaunchInput) {
  const result: BootEnvironment = input.environment
  return result
}

function legacyStorePresent(databasePath: string) {
  // An unreadable file throws, and the start then leaves the Host to the GUI's usual path.
  return legacyDatabaseFileStateSync(databasePath) === 'present'
}

/**
 * The environment the GUI's own launch would give the Host (`sessionHostChildEnvironment`). The
 * main bundle has not yet moved TMPDIR back to the Host temp directory (`restoreHostTemporary
 * Directory`) or set Pi's package directory, so the first is done here and the second is the
 * user's own value, which is what the GUI passes on too.
 */
function prelaunchEnvironment(input: SessionHostPrelaunchInput, userDataRoot: string) {
  const environment: Record<string, string | undefined> = { ...input.environment }
  const known: BootEnvironment = environment
  const hostTemporaryDirectory = known.OPENWAGGLE_HOST_TMPDIR
  if (hostTemporaryDirectory) {
    for (const name of TEMPORARY_DIRECTORY_VARIABLES) environment[name] = hostTemporaryDirectory
  }
  // Before Electron is ready in the Host, whose secret store reaches the session bus through it.
  fillLinuxSessionBusAddress(environment, {
    platform: input.platform,
    ...(input.uid === undefined ? {} : { uid: input.uid }),
    exists: input.pathExists ?? existsSync,
  })
  const logLevel = known.OPENWAGGLE_LOG_LEVEL
  return sessionHostChildEnvironmentFrom({
    safeEnvironment: sessionHostSafeEnvironment(
      environment,
      buildNpmCompatiblePath(known.PATH, input.platform, input.homeDirectory),
    ),
    userDataRoot,
    ...(isLogLevel(logLevel) ? { logLevel } : {}),
    startupTimings: startupTimingsRequestedBy({
      environment,
      commandLine: input.app.commandLine,
    }),
    // The desktop app this shim starts probes the login shell and caches it from now on.
    shellEnvironmentRefreshedSince: (input.now ?? Date.now)(),
  })
}

function trackLaunchedHost(child: ChildProcess, userDataRoot: string, launchClaim: string) {
  let ended = false
  const { promise, resolve } = Promise.withResolvers<void>()
  const end = () => {
    ended = true
    resolve()
  }
  child.once('spawn', () => child.unref())
  child.once('error', end)
  child.once('exit', end)
  const prelaunch: SessionHostPrelaunch = {
    userDataRoot,
    ended: promise,
    hasEnded: () => ended,
    launchClaim,
  }
  return prelaunch
}

/**
 * Launches the Session Host now when this start would launch one anyway, and records it for the
 * GUI. Never throws: the GUI's usual Host start covers every case this one leaves out or fails.
 */
export function startSessionHostPrelaunch(input: SessionHostPrelaunchInput) {
  try {
    const userDataRoot =
      launchEnvironment(input).OPENWAGGLE_USER_DATA_DIR || input.app.getPath('userData')
    const decision = sessionHostPrelaunchDecision({
      platform: input.platform,
      desktopApp: input.desktopApp,
      userDataRoot,
      // The Host temp directory (`hostTemporaryDirectory`), which the main bundle reads the same way.
      temporaryRoot: () =>
        launchEnvironment(input).OPENWAGGLE_HOST_TMPDIR || input.temporaryDirectory(),
      pathExists: input.pathExists ?? existsSync,
      legacyStorePresent: input.legacyStorePresent ?? legacyStorePresent,
    })
    if (decision.kind !== 'launch') {
      const result: SessionHostPrelaunchDecision | null = decision
      return result
    }
    const appImagePath = launchEnvironment(input).APPIMAGE
    const target = {
      platform: input.platform,
      isPackaged: input.app.isPackaged,
      appPath: input.app.getAppPath(),
      ...(appImagePath ? { appImagePath } : {}),
    }
    const launcherPath = appImageSessionHostLauncherPath(target)
    const command = sessionHostLaunchCommand({
      ...target,
      executablePath: input.executablePath,
      ...(launcherPath === undefined
        ? {}
        : { appImageLauncher: (input.readLauncher ?? readLauncherFile)(launcherPath) }),
    })
    // Before the spawn: a client that starts while this Host loads must find the launch claimed.
    const launchClaim = (input.claimLaunch ?? claimLaunch)(sessionHostStateRoot(userDataRoot))
    const child = (input.spawn ?? spawnDetachedProcess)(
      sessionHostLaunch(command, prelaunchEnvironment(input, userDataRoot)),
    )
    ;(input.record ?? recordSessionHostPrelaunch)(
      trackLaunchedHost(child, userDataRoot, launchClaim),
    )
    const result: SessionHostPrelaunchDecision | null = decision
    return result
  } catch {
    return null
  }
}
