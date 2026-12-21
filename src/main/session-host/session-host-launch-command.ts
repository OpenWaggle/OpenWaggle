/**
 * How a detached Session Host is started: its command, switches and environment. Kept free of
 * OpenWaggle runtime imports (no `env.ts`, logger or Effect), because the boot shim launches the
 * GUI's Host from it before the main bundle loads (src/main/boot/session-host-prelaunch.ts), and
 * everything the shim imports is compiled on every launch. The launcher re-exports it.
 */
import { HOST_NODE_EXPOSE_GC_OPTION } from '../application-cli-arguments'
import { APPIMAGE_SESSION_HOST_LAUNCHER_NAME, HOST_BOOT_FILE_NAME } from '../host-main-file'

/** Passed to a Host launched by a GUI that measures its startup, which has no switches. */
export const STARTUP_TIMINGS_ENVIRONMENT_VARIABLE = 'OPENWAGGLE_STARTUP_TIMINGS'
export const STARTUP_TIMINGS_SWITCH = 'openwaggle-startup-timings'

/**
 * The switch of a Host a service manager runs in the foreground (`openwaggle host run`, ADR 0095),
 * which keeps running while idle until it is stopped. The standalone build's boot entry adds it.
 */
export { SESSION_HOST_SERVICE_SWITCH } from '../boot/node-entry-invocation'

export type SessionHostLogLevel = 'debug' | 'info' | 'warn' | 'error'

/**
 * Passed to a Host launched by the desktop app, which probes the login shell itself and caches
 * the result: the epoch ms from which a cached entry is that refresh. The Host waits for it
 * instead of running a second login shell (`startDesktopShellEnvironment`).
 */
export const SHELL_ENVIRONMENT_REFRESHED_SINCE_VARIABLE =
  'OPENWAGGLE_SHELL_ENVIRONMENT_REFRESHED_SINCE'

/**
 * The boot shim imports this module before the platform services exist, so it builds paths as
 * text, with the separator of the platform it launches on.
 */
function joinPath(platform: NodeJS.Platform, ...parts: readonly string[]) {
  return parts.join(platform === 'win32' ? '\\' : '/')
}

/** The folder of a Linux path, which an AppImage's paths are. */
function linuxDirectoryOf(filePath: string) {
  return filePath.slice(0, filePath.lastIndexOf('/'))
}

/**
 * The Session Host's Node entry inside the app: its boot entry (`out/main/host-boot.js`), which
 * turns on the compile cache and loads `host-main.js`. In a packaged app a path inside `app.asar`,
 * which Electron as Node reads like a directory.
 */
export function sessionHostNodeEntryPath(
  appPath: string,
  platform: NodeJS.Platform = process.platform,
) {
  return joinPath(platform, appPath, 'out', 'main', HOST_BOOT_FILE_NAME)
}

/**
 * Electron's binary runs the Host's Node entry as Node only with this variable set. The launch sets
 * it itself: the safe environment strips an inherited one, and the Host removes it from its own
 * environment once it runs, so its tools and terminals do not inherit it.
 */
const RUN_AS_NODE_ENVIRONMENT: Readonly<Record<string, string>> = { ELECTRON_RUN_AS_NODE: '1' }

/**
 * The AppImage Host launcher among the app's resources (`extraResources` in electron-builder.ts,
 * from `scripts/appimage-session-host.sh`).
 */
export const APPIMAGE_SESSION_HOST_LAUNCHER_RESOURCE = 'appimage-session-host.sh'

/** Where the app reads a Host launch, the parts of it that decide which launch it is. */
interface SessionHostLaunchTarget {
  readonly platform: NodeJS.Platform
  readonly isPackaged: boolean
  readonly appPath: string
  readonly appImagePath?: string
  /**
   * The executable is Node itself, not Electron: the standalone build's Node entry launching its
   * own Host (ADR 0095). It runs the entry as is, without Electron's switch, and never as an
   * AppImage.
   */
  readonly onNode?: boolean
}

/** The AppImage this packaged Linux app runs from, whose Host starts from a mount of its own. */
function packagedAppImage(input: SessionHostLaunchTarget) {
  // Linux only, where an absolute path starts at `/`.
  return !input.onNode &&
    input.platform === 'linux' &&
    input.isPackaged &&
    input.appImagePath?.startsWith('/')
    ? input.appImagePath
    : undefined
}

/**
 * The AppImage Host launcher the caller reads before it launches the Host, or undefined when the
 * launch needs none: the resource beside `app.asar`, read while the app's mount still exists.
 */
export function appImageSessionHostLauncherPath(input: SessionHostLaunchTarget) {
  return packagedAppImage(input) === undefined
    ? undefined
    : `${linuxDirectoryOf(input.appPath)}/${APPIMAGE_SESSION_HOST_LAUNCHER_RESOURCE}`
}

/**
 * The launch of an AppImage's Host from its own mount: `sh -c` with the launcher's text, read by
 * the caller from the app's resources, since the app's mount ends with the app. The Host's
 * executable and entry are at the same places in its mount as the app's are in the app's.
 */
function appImageSessionHostLaunchCommand(input: {
  readonly appImagePath: string
  readonly executablePath: string
  readonly appPath: string
  readonly launcher: string
}) {
  const root = linuxDirectoryOf(input.executablePath)
  const entryPath = sessionHostNodeEntryPath(input.appPath, 'linux')
  return {
    command: '/bin/sh',
    args: [
      '-c',
      input.launcher,
      APPIMAGE_SESSION_HOST_LAUNCHER_NAME,
      input.appImagePath,
      input.executablePath.slice(root.length + 1),
      entryPath.slice(root.length + 1),
      HOST_NODE_EXPOSE_GC_OPTION,
    ],
    environment: {},
  }
}

/**
 * How a Host is started (ADR 0090): the app's executable as Node (`ELECTRON_RUN_AS_NODE=1`) running
 * the Host's Node entry, with V8's gc exposed for its idle slim. Without Chromium it needs none of
 * the window's sandbox, credential store or display switches. A packaged AppImage runs from a
 * mount that ends with the app, so its Host runs the same executable and entry from a mount of
 * its own (`scripts/appimage-session-host.sh`), whose text the caller reads first
 * (`appImageSessionHostLauncherPath`).
 */
export function sessionHostLaunchCommand(
  input: SessionHostLaunchTarget & {
    readonly executablePath: string
    readonly appImageLauncher?: string
  },
) {
  const appImagePath = packagedAppImage(input)
  if (appImagePath !== undefined) {
    // A plain error: the boot shim carries this module, so it stays small.
    if (input.appImageLauncher === undefined) throw new Error('AppImage Host launcher not read')
    return appImageSessionHostLaunchCommand({
      appImagePath,
      executablePath: input.executablePath,
      appPath: input.appPath,
      launcher: input.appImageLauncher,
    })
  }
  return {
    command: input.executablePath,
    args: [HOST_NODE_EXPOSE_GC_OPTION, sessionHostNodeEntryPath(input.appPath, input.platform)],
    environment: input.onNode ? {} : RUN_AS_NODE_ENVIRONMENT,
  }
}

/** The detached launch: the command, its arguments and the child environment it adds to. */
export function sessionHostLaunch(
  command: ReturnType<typeof sessionHostLaunchCommand>,
  environment: Readonly<Record<string, string | undefined>>,
) {
  return {
    command: command.command,
    args: command.args,
    environment: { ...environment, ...command.environment },
  }
}

/** The switches of the Electron process that launches a Host. */
export interface SessionHostLaunchSwitches {
  readonly hasSwitch: (name: string) => boolean
  readonly getSwitchValue: (name: string) => string
}

/** Client-scoped OpenWaggle credentials and Electron execution switches a Host must not keep. */
const CLIENT_SCOPED_ENVIRONMENT_VARIABLES = [
  'ELECTRON_RUN_AS_NODE',
  'OPENWAGGLE_CLI_OUTPUT_FD',
  'OPENWAGGLE_PROFILE',
  'OPENWAGGLE_PROFILE_CREDENTIAL_FILE',
  'OPENWAGGLE_AGENT_RUN',
  'OPENWAGGLE_AUTOMATION_LEASE_TOKEN',
  SHELL_ENVIRONMENT_REFRESHED_SINCE_VARIABLE,
  // Stands in for /proc/self/mountinfo in the AppImage launcher's tests only
  // (scripts/appimage-session-host.sh): a value the user set never reaches a launcher.
  'OPENWAGGLE_TEST_MOUNTINFO',
] as const

/**
 * Detached Session Hosts are the user's durable Pi runtime and need provider credentials and shell
 * agent state. Strip only client-scoped OpenWaggle credentials and Electron execution switches,
 * which must never become daemon authority.
 */
export function sessionHostSafeEnvironment(
  environment: Readonly<Record<string, string | undefined>>,
  npmCompatiblePath: string,
) {
  const childEnvironment: Record<string, string | undefined> = {
    ...environment,
    PATH: npmCompatiblePath,
  }
  for (const name of CLIENT_SCOPED_ENVIRONMENT_VARIABLES) delete childEnvironment[name]
  return childEnvironment
}

/**
 * The detached Host outlives the client that starts it, so it must not retain the client's
 * client-scoped credentials or inherit Electron's Node-compatibility switch. Provider and shell
 * environment must survive because this process owns Pi Runs after the launching client exits.
 */
export function sessionHostChildEnvironmentFrom(input: {
  readonly safeEnvironment: Readonly<Record<string, string | undefined>>
  readonly userDataRoot: string
  readonly logLevel?: SessionHostLogLevel
  /** The launching GUI measures its startup, so the Host marks its own too. */
  readonly startupTimings?: boolean
  /** The launching desktop app refreshes the login-shell cache from this epoch ms on. */
  readonly shellEnvironmentRefreshedSince?: number
}) {
  const refreshedSince = input.shellEnvironmentRefreshedSince
  return {
    ...input.safeEnvironment,
    OPENWAGGLE_USER_DATA_DIR: input.userDataRoot,
    ...(input.logLevel ? { OPENWAGGLE_LOG_LEVEL: input.logLevel } : {}),
    ...(input.startupTimings ? { [STARTUP_TIMINGS_ENVIRONMENT_VARIABLE]: '1' } : {}),
    ...(refreshedSince === undefined
      ? {}
      : { [SHELL_ENVIRONMENT_REFRESHED_SINCE_VARIABLE]: String(refreshedSince) }),
  }
}

/** Whether this process measures its startup: the GUI's switch, or a launching GUI's variable. */
export function startupTimingsRequestedBy(input: {
  readonly environment: Readonly<Record<string, string | undefined>>
  readonly commandLine: Pick<SessionHostLaunchSwitches, 'hasSwitch'>
}) {
  return (
    input.environment[STARTUP_TIMINGS_ENVIRONMENT_VARIABLE] === '1' ||
    input.commandLine.hasSwitch(STARTUP_TIMINGS_SWITCH)
  )
}
