/**
 * How a detached Session Host is started: its command, switches and environment. Kept free of
 * OpenWaggle runtime imports (no `env.ts`, logger or Effect), because the boot shim launches the
 * GUI's Host from it before the main bundle loads (src/main/boot/session-host-prelaunch.ts), and
 * everything the shim imports is compiled on every launch. The launcher re-exports it.
 */
import path from 'node:path'

import {
  FORWARDED_DISPLAY_SWITCH,
  HOST_EXPOSE_GC_SWITCH,
  HOST_NODE_EXPOSE_GC_OPTION,
} from '../application-cli-arguments'
import { HOST_MAIN_FILE_NAME } from '../host-main-file'

/** The internal argument that turns an OpenWaggle process into the detached Session Host. */
export const SESSION_HOST_INTERNAL_COMMAND = 'session-host-internal'

/** Passed to a Host launched by a GUI that measures its startup, which has no switches. */
export const STARTUP_TIMINGS_ENVIRONMENT_VARIABLE = 'OPENWAGGLE_STARTUP_TIMINGS'
export const STARTUP_TIMINGS_SWITCH = 'openwaggle-startup-timings'

export type SessionHostLogLevel = 'debug' | 'info' | 'warn' | 'error'

/**
 * Passed to a Host launched by the desktop app, which probes the login shell itself and caches
 * the result: the epoch ms from which a cached entry is that refresh. The Host waits for it
 * instead of running a second login shell (`startDesktopShellEnvironment`).
 */
export const SHELL_ENVIRONMENT_REFRESHED_SINCE_VARIABLE =
  'OPENWAGGLE_SHELL_ENVIRONMENT_REFRESHED_SINCE'

/**
 * The Session Host's Node entry inside the app (`out/main/host-main.js`): in a packaged app a path
 * inside `app.asar`, which Electron as Node reads like a directory.
 */
export function sessionHostNodeEntryPath(appPath: string) {
  return path.join(appPath, 'out', 'main', HOST_MAIN_FILE_NAME)
}

/**
 * Electron's binary runs the Host's Node entry as Node only with this variable set. The launch sets
 * it itself: the safe environment strips an inherited one, and the Host removes it from its own
 * environment once it runs, so its tools and terminals do not inherit it.
 */
const RUN_AS_NODE_ENVIRONMENT: Readonly<Record<string, string>> = { ELECTRON_RUN_AS_NODE: '1' }

/**
 * The Linux display backend switches this process was started with, read from Electron's parsed
 * command line: the same source as the sibling forwarded switches, so an application argument that
 * merely reads like a switch (a prompt word after `--`, say) is never mistaken for one.
 */
function displayBackendSwitches(commandLine: SessionHostLaunchSwitches) {
  const valueSwitches = ['ozone-platform', 'ozone-platform-hint'].map(
    (name) => `--${name}=${commandLine.getSwitchValue(name)}`,
  )
  // A switch the Host's parser cannot recognize as a runtime prefix would kill it at parse time,
  // so forward exactly the values that parser accepts (applicationCliArguments).
  return [
    ...valueSwitches,
    ...(commandLine.hasSwitch('disable-gpu') ? ['--disable-gpu'] : []),
  ].filter((argument) => FORWARDED_DISPLAY_SWITCH.test(argument))
}

/**
 * How a Host is started (ADR 0084): the app's executable as Node (`ELECTRON_RUN_AS_NODE=1`) running
 * the Host's Node entry, with V8's gc exposed for its idle slim. Without Chromium it needs none of
 * the window's sandbox, credential store or display switches. A packaged AppImage is the
 * exception: its executable lives in a mount that ends with the app, and the AppImage's own
 * launcher can reach the entry only through the app's command line, so that Host stays the Electron
 * process the AppImage starts, with the GUI's Chromium switches.
 */
export function sessionHostLaunchCommand(input: {
  readonly platform: NodeJS.Platform
  readonly isPackaged: boolean
  readonly executablePath: string
  readonly appPath: string
  readonly appImagePath?: string
  readonly parentNoSandbox?: boolean
  /** Chromium's --use-mock-keychain on the GUI: QA keeps credential prompts off the screen. */
  readonly parentUseMockKeychain?: boolean
  /** The value of the GUI's --password-store switch, which only Linux Chromium reads. */
  readonly parentPasswordStore?: string
  /** The GUI's display backend switches, which an AppImage Host repeats (FORWARDED_DISPLAY_SWITCH). */
  readonly parentDisplaySwitches?: readonly string[]
}) {
  if (
    input.platform === 'linux' &&
    input.isPackaged &&
    input.appImagePath &&
    path.isAbsolute(input.appImagePath)
  ) {
    // Restricted Linux environments may launch the GUI with this explicit Electron switch; never
    // disable the sandbox by default.
    const electronArguments = [
      HOST_EXPOSE_GC_SWITCH,
      ...(input.parentNoSandbox ? ['--no-sandbox'] : []),
      ...(input.parentUseMockKeychain ? ['--use-mock-keychain'] : []),
      ...(input.parentPasswordStore ? [`--password-store=${input.parentPasswordStore}`] : []),
      ...(input.parentDisplaySwitches ?? []),
    ]
    return {
      command: input.appImagePath,
      args: [...electronArguments, SESSION_HOST_INTERNAL_COMMAND],
      environment: {},
    }
  }
  return {
    command: input.executablePath,
    args: [HOST_NODE_EXPOSE_GC_OPTION, sessionHostNodeEntryPath(input.appPath)],
    environment: RUN_AS_NODE_ENVIRONMENT,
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

/** The switches of this Electron process that its Host launch command depends on. */
export interface SessionHostLaunchSwitches {
  readonly hasSwitch: (name: string) => boolean
  readonly getSwitchValue: (name: string) => string
}

/** The command that launches a Host with the switches the launching process was started with. */
export function sessionHostLaunchCommandFor(input: {
  readonly platform: NodeJS.Platform
  readonly isPackaged: boolean
  readonly executablePath: string
  readonly appPath: string
  readonly appImagePath?: string
  readonly commandLine: SessionHostLaunchSwitches
}) {
  const passwordStore = input.commandLine.getSwitchValue('password-store')
  return sessionHostLaunchCommand({
    platform: input.platform,
    isPackaged: input.isPackaged,
    executablePath: input.executablePath,
    appPath: input.appPath,
    parentNoSandbox: input.commandLine.hasSwitch('no-sandbox'),
    parentUseMockKeychain: input.commandLine.hasSwitch('use-mock-keychain'),
    ...(passwordStore ? { parentPasswordStore: passwordStore } : {}),
    parentDisplaySwitches: displayBackendSwitches(input.commandLine),
    ...(input.appImagePath ? { appImagePath: input.appImagePath } : {}),
  })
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
