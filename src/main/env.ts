import { decodeUnknownOrThrow, Schema, type SchemaType } from '@shared/schema'
import { homeDirectory } from './adapters/platform/platform-info'
import { installLinuxSessionBusEnvironment as fillLinuxSessionBusFromBoot } from './boot/profile-directories'
import { applyPreparedEnvironment, type PreparedEnvironment } from './domain/prepared-environment'
import {
  buildNpmCompatiblePath,
  readEnvironmentValue,
  setEnvironmentValue,
  shouldExcludeInteractiveTerminalEnvKey,
  stripAppImageRuntimeEnv,
} from './environment-paths'
import { liveEnvSchema, SOURCE_CONTROL_CLI_STRIPPED_VARIABLES } from './env-live-schema'
import { PROXY_VARIABLES, withUserProxyEnvironment } from './host-proxy-environment'
import { withoutLaunchingTerminalSession } from './launching-terminal-environment'
import {
  applyPiPackageDirectoryTo,
  withShellPiPackageDirectory,
} from './pi-package-directory-environment'
import {
  SHELL_ENVIRONMENT_REFRESHED_SINCE_VARIABLE,
  sessionHostSafeEnvironment,
} from './session-host/session-host-launch-command'

const optionalUrlSchema = Schema.optionalKey(
  Schema.String.pipe(
    Schema.check(
      Schema.makeFilter((value) => {
        try {
          new URL(value) // Throws unless the value is a valid URL.
          return true
        } catch {
          return 'Must be a valid URL.'
        }
      }),
    ),
  ),
)

const optionalString = Schema.optionalKey(Schema.String)
const optionalFlag = Schema.optionalKey(Schema.Literal('1'))
const LOG_LEVEL = Schema.Literals(['debug', 'info', 'warn', 'error'])

const envSchema = Schema.Struct({
  PATH: optionalString,
  APPIMAGE: optionalString,
  ELECTRON_RENDERER_URL: optionalUrlSchema,
  OPENWAGGLE_AUTOMATION: optionalFlag,
  OPENWAGGLE_AUTOMATION_FIRST_PARTY_EXTENSIONS: optionalFlag,
  OPENWAGGLE_AUTOMATION_PI_EXTENSIONS: optionalString, // Hidden QA Pi fixtures
  OPENWAGGLE_AUTOMATION_EXTENSIONS_DIRECTORY: optionalString, // Browse's list file for hidden QA
  OPENWAGGLE_AUTOMATION_LEASE_TOKEN: optionalString,
  OPENWAGGLE_AUTOMATION_PROJECT_PATH: optionalString,
  /** Hidden QA downloads the voice model in the background too, as a first launch does (#464). */
  OPENWAGGLE_AUTOMATION_VOICE_MODEL: optionalFlag,
  OPENWAGGLE_USER_DATA_DIR: optionalString,
  OPENWAGGLE_DISABLE_SINGLE_INSTANCE: optionalString,
  OPENWAGGLE_LOG_LEVEL: Schema.optionalKey(LOG_LEVEL),
  OPENWAGGLE_CLI_OUTPUT_FD: optionalString,
  OPENWAGGLE_PROFILE: optionalString,
  OPENWAGGLE_PROFILE_CREDENTIAL_FILE: optionalString,
  OPENWAGGLE_AGENT_RUN: optionalFlag,
  /** The Host's own temp directory, preserved in agent tool processes whose TMPDIR is a scratch dir. */
  OPENWAGGLE_HOST_TMPDIR: optionalString,
  /** Usage statistics opt-outs (ADR 0046), interpreted by `resolveUsageStatisticsEnablement`. */
  DO_NOT_TRACK: optionalString,
  PI_TELEMETRY: optionalString,
  CI: optionalString,
  SystemRoot: optionalString,
  TEMP: optionalString,
  TMP: optionalString,
  USERPROFILE: optionalString,
  LOCALAPPDATA: optionalString,
})

export type Env = SchemaType<typeof envSchema>

/**
 * The live process environment, decoded now (unlike the startup {@link env} snapshot):
 * desktop-shell hydration and `withTemporaryProcessEnv` change `process.env` while the app runs.
 */
export function readLiveEnv() {
  return decodeUnknownOrThrow(liveEnvSchema, process.env)
}

export const env: Env = decodeUnknownOrThrow(envSchema, process.env)

export const logLevel = env.OPENWAGGLE_LOG_LEVEL ?? 'info'

const TEMPORARY_DIRECTORY_VARIABLES = ['TMPDIR', 'TMP', 'TEMP'] as const

/**
 * An OpenWaggle process started from an agent's shell tool (the `openwaggle` CLI, or `bun run dev`)
 * inherits that Session's scratch directory as TMPDIR, TMP, and TEMP. Its own temp files belong in
 * the Host temp directory the agent environment keeps in OPENWAGGLE_HOST_TMPDIR, or archiving the
 * Session would delete them under the running process.
 */
export function restoreHostTemporaryDirectory(
  environment: NodeJS.ProcessEnv = process.env,
  hostTemporaryDirectory = env.OPENWAGGLE_HOST_TMPDIR,
) {
  if (!hostTemporaryDirectory) return
  for (const name of TEMPORARY_DIRECTORY_VARIABLES) environment[name] = hostTemporaryDirectory
}

/** Unlike the startup snapshot above, PATH can change after desktop-shell hydration. */
export function getCurrentProcessPath() {
  return readLiveEnv().PATH
}

const livePiEnvSchema = Schema.Struct({
  PI_CODING_AGENT_SESSION_DIR: optionalString,
})

/** Pi's session directory override, read live like PATH: Pi reads it when it opens a session. */
export const getPiSessionDirectoryOverride = () =>
  decodeUnknownOrThrow(livePiEnvSchema, process.env).PI_CODING_AGENT_SESSION_DIR

const TERMINAL_PROGRAM_NAME = 'OpenWaggle'
const TERMINAL_TYPE = 'xterm-256color'
const TERMINAL_COLOR_TYPE = 'truecolor'

let temporaryProcessEnvQueue: Promise<void> = Promise.resolve()

/** This process's environment, filled in from the login shell and the proxy setting (ADR 0107). */
export function liveProcessEnvironment() {
  return process.env
}

/** The launching app's login-shell refresh time, removed so no child of this Host inherits it. */
export function takeShellEnvironmentRefreshedSince() {
  const since = Number(process.env[SHELL_ENVIRONMENT_REFRESHED_SINCE_VARIABLE])
  Reflect.deleteProperty(process.env, SHELL_ENVIRONMENT_REFRESHED_SINCE_VARIABLE)
  return Number.isSafeInteger(since) && since > 0 ? since : undefined
}

/**
 * A Host Electron's binary runs as Node (ADR 0090) takes `ELECTRON_RUN_AS_NODE` out of its own
 * environment once running, so the agent's tools and terminals it starts do not run an Electron
 * app as Node; its child scripts set it again (`makeNodeChildScriptRuntime`).
 */
export function dropElectronRunAsNode() {
  Reflect.deleteProperty(process.env, 'ELECTRON_RUN_AS_NODE')
}

/** Fills a missing Linux session bus address in this process before Electron is ready. */
export const installLinuxSessionBusEnvironment = () => fillLinuxSessionBusFromBoot(process.env)

/** Points bundled Pi at its installed package (see `pi-package-directory-environment.ts`). */
export const applyPiPackageDirectory = (directory?: string) =>
  applyPiPackageDirectoryTo(directory, process.env)

/** Safe environment for child processes: essential variables only, no API key or other secret of
 * the parent, but the six proxy variables (ADR 0107), whose address may carry the proxy's user
 * name and password: git, package managers and curl need them to sign in. */
export function getSafeChildEnv() {
  const live = readLiveEnv()
  return {
    PATH: getNpmCompatiblePath(),
    HOME: live.HOME,
    SHELL: live.SHELL,
    TERM: live.TERM,
    LANG: live.LANG,
    USER: live.USER,
    TMPDIR: live.TMPDIR,
    ...readEnvironmentVariables(PROXY_VARIABLES),
  }
}

/** Minimum environment required by the built-in Windows PowerShell security helper. */
export function getWindowsSecurityChildEnv() {
  const live = readLiveEnv()
  return {
    PATH: getNpmCompatiblePath(),
    SystemRoot: live.SystemRoot,
    TEMP: live.TEMP,
    TMP: live.TMP,
    USERPROFILE: live.USERPROFILE,
  }
}

/** A detached Session Host's environment; it reads Pi's `httpProxy` itself (ADR 0107). */
export function getSessionHostChildEnv() {
  return sessionHostSafeEnvironment(
    withUserProxyEnvironment(withShellPiPackageDirectory(process.env)),
    getNpmCompatiblePath(),
  )
}

/**
 * Minimal environment for OS credential helpers used by browser-cookie import.
 * Linux Secret Service needs the session bus/display variables; Windows
 * PowerShell needs the Windows root/temp variables. No unrelated secrets pass
 * through to either subprocess.
 */
export function getBrowserCredentialChildEnv() {
  const live = readLiveEnv()
  return {
    ...getSafeChildEnv(),
    DBUS_SESSION_BUS_ADDRESS: live.DBUS_SESSION_BUS_ADDRESS,
    DISPLAY: live.DISPLAY,
    LC_ALL: live.LC_ALL,
    SystemRoot: live.SystemRoot,
    TEMP: live.TEMP,
    TMP: live.TMP,
    USERNAME: live.USERNAME,
    WAYLAND_DISPLAY: live.WAYLAND_DISPLAY,
    WINDIR: live.WINDIR,
    XDG_RUNTIME_DIR: live.XDG_RUNTIME_DIR,
  }
}

/** Windows profile roots used only for installed-browser discovery. */
export function getBrowserImportPathEnv() {
  const live = readLiveEnv()
  const appData = live.APPDATA?.trim()
  const localAppData = live.LOCALAPPDATA?.trim()
  return {
    ...(appData ? { appData } : {}),
    ...(localAppData ? { localAppData } : {}),
  }
}

/**
 * Full user environment for an interactive terminal.
 *
 * Unlike ordinary app subprocesses, a terminal is the user's command authority:
 * shell integrations, agents, display servers, proxies, locales, and toolchains
 * must remain available. Only app-control variables and known Node/Electron code
 * injection controls are removed. A new snapshot is built for every terminal
 * spawn so environment changes made while OpenWaggle is running are observed.
 */
export function getInteractiveTerminalEnv(appVersion: string, overrides: PreparedEnvironment = {}) {
  const inherited: Record<string, string> = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (typeof value !== 'string' || shouldExcludeInteractiveTerminalEnvKey(key)) continue
    inherited[key] = value
  }

  const terminalEnv = stripAppImageRuntimeEnv(
    withShellPiPackageDirectory(withoutLaunchingTerminalSession(inherited, process.platform)),
  )
  setEnvironmentValue(
    terminalEnv,
    'PATH',
    buildNpmCompatiblePath(
      readEnvironmentValue(terminalEnv, 'PATH'),
      process.platform,
      homeDirectory(),
    ),
  )
  setEnvironmentValue(terminalEnv, 'TERM', TERMINAL_TYPE)
  setEnvironmentValue(terminalEnv, 'COLORTERM', TERMINAL_COLOR_TYPE)
  setEnvironmentValue(terminalEnv, 'TERM_PROGRAM', TERMINAL_PROGRAM_NAME)
  setEnvironmentValue(terminalEnv, 'TERM_PROGRAM_VERSION', appVersion)
  const allowed = Object.fromEntries(
    Object.entries(overrides).filter(
      ([name]) => !['T3CODE_PROJECT_ROOT', 'T3CODE_WORKTREE_PATH'].includes(name.toUpperCase()),
    ),
  )
  return applyPreparedEnvironment(terminalEnv, allowed, process.platform === 'win32')
}

/**
 * Environment for source-control CLI calls.
 * Strips provider token variables so gh/glab use their keyring-stored credentials for the exact
 * host selected by the validated Git remote. Inherited tokens from CI or developer tooling can
 * silently select a different identity or be disclosed to an attacker-controlled custom host.
 */
export function getSourceControlCliEnv() {
  const env: Record<string, string | undefined> = {
    ...process.env,
    PATH: getNpmCompatiblePath(),
  }
  for (const name of SOURCE_CONTROL_CLI_STRIPPED_VARIABLES) delete env[name]
  return env
}

/** Named environment values for modules that may not read `process.env` themselves. */
export function readEnvironmentVariables<N extends string>(names: readonly N[]) {
  const values: Partial<Record<N, string>> = {}
  for (const name of names) if (process.env[name]) values[name] = process.env[name]
  return values
}

/**
 * The current environment plus explicit overrides, for child git invocations that need extra
 * variables (e.g. `GIT_INDEX_FILE`) while still inheriting PATH/HOME. Only `env.ts` reads it.
 */
export function getEnvWithOverrides(overrides: Readonly<Record<string, string>>) {
  return { ...withShellPiPackageDirectory(process.env), ...overrides }
}

export function getNpmCompatiblePath() {
  return buildNpmCompatiblePath(readLiveEnv().PATH, process.platform, homeDirectory())
}

export async function withNpmCompatibleProcessEnv<T>(operation: () => Promise<T>) {
  return withTemporaryProcessEnv({ PATH: getNpmCompatiblePath() }, operation)
}

export async function withTemporaryProcessEnv<T>(
  overrides: Readonly<Record<string, string>>,
  operation: () => Promise<T>,
) {
  const release = await acquireTemporaryProcessEnvLock()
  const previousValues = new Map<string, string | undefined>()

  for (const [key, value] of Object.entries(overrides)) {
    previousValues.set(key, process.env[key])
    process.env[key] = value
  }

  try {
    return await operation()
  } finally {
    for (const [key, previousValue] of previousValues) {
      if (previousValue === undefined) {
        delete process.env[key]
        continue
      }
      process.env[key] = previousValue
    }
    release()
  }
}

async function acquireTemporaryProcessEnvLock() {
  const previous = temporaryProcessEnvQueue
  let releaseCurrent: (() => void) | undefined
  temporaryProcessEnvQueue = new Promise<void>((resolve) => {
    releaseCurrent = resolve
  })
  await previous
  return () => releaseCurrent?.()
}
