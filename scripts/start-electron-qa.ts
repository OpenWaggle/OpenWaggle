import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { chromium, type Browser, type Page } from '@playwright/test'
import { AUTOMATION_IDENTITY_QUERY_PARAM } from '@shared/constants/electron-automation'
import { isProcessAlive, type QaLease, readQaLease, releaseQaLease } from './electron-qa-lease'
import { observeElectronQaChildExit, stopElectronQaChild } from './electron-qa-process'
import {
  describeQaSelfStop,
  isQaLauncherOrphaned,
  qaLifetimeMinutes,
  watchQaLauncher,
} from './electron-qa-self-stop'
import { describeQaStopRequest, watchQaStopRequests } from './electron-qa-stop-request'
import {
  captureRequiredQaEvidence,
  completeElectronQaShutdown,
  stopElectronQaSessionHost,
} from './electron-qa-shutdown'
import { acquireQaSlot, QA_HOST, qaReadyLines } from './electron-qa-slot'
import { lockQaStart } from './electron-qa-start-lock'
import { startQaWatchdog } from './electron-qa-watchdog'
import { electronDevInvocation } from './run-electron-dev'
import { buildSafeElectronEnvironment } from './safe-electron-environment'
import { scriptEnv } from './support/env'
import { isInvokedDirectly } from './support/direct-invocation'

const CDP_TIMEOUT_MS = 60_000
const CDP_POLL_INTERVAL_MS = 100

interface QaConnection {
  readonly browser: Browser
  readonly page: Page
}

class QaCdpIdentityError extends Error {}

/** The QA app's home inside its profile, removed with it. */
const QA_HOME_DIRECTORY = 'qa-home'

function qaHome(lease: Pick<QaLease, 'metadata'>) {
  const home = path.join(lease.metadata.profilePath, QA_HOME_DIRECTORY)
  return { home, piAgentDir: path.join(home, '.pi', 'agent') }
}

/**
 * Creates the QA home, which tools the app starts expect to exist. It runs before the launcher's
 * cleanup is armed, so a failure releases the lease, and its profile, itself.
 */
export async function prepareQaHome(
  lease: QaLease,
  dependencies: {
    readonly makeDirectory: (directory: string) => Promise<unknown>
    readonly release: (lease: QaLease) => Promise<void>
  } = {
    makeDirectory: (directory) => fs.mkdir(directory, { recursive: true }),
    release: releaseQaLease,
  },
) {
  try {
    await dependencies.makeDirectory(qaHome(lease).piAgentDir)
  } catch (error) {
    await dependencies.release(lease)
    throw error
  }
}

const FORWARDED_FLAGS = [
  'OPENWAGGLE_AUTOMATION_FIRST_PARTY_EXTENSIONS',
  'OPENWAGGLE_AUTOMATION_PROJECT_MCP',
  'OPENWAGGLE_AUTOMATION_VOICE_MODEL',
] as const

// QA fixture Pi extensions (a fake provider or a router), a local extension list for Browse in
// place of openwaggle.ai's (#671), and the folders whose `trusted.main` may run (ADR 0102).
const FORWARDED_VALUES = [
  'OPENWAGGLE_AUTOMATION_PI_EXTENSIONS',
  'OPENWAGGLE_AUTOMATION_EXTENSIONS_DIRECTORY',
  'OPENWAGGLE_AUTOMATION_TRUSTED_MAIN',
] as const

function forwardedCallerVariables(caller: ReturnType<typeof scriptEnv>) {
  const forwarded: Record<string, string> = {}
  for (const name of FORWARDED_FLAGS) if (caller[name] === '1') forwarded[name] = '1'
  for (const name of FORWARDED_VALUES) {
    const value = caller[name]
    if (value) forwarded[name] = value
  }
  return forwarded
}

/**
 * The QA app's environment. HOME, the Pi agent directory, and user data all live in the lease's
 * ephemeral profile: overriding user data alone still migrates the real `~/.openwaggle` and
 * `~/.pi/agent` files, so the launcher never inherits them.
 *
 * Automation disables executable Pi extensions, which also hides the first-party tools (MCP server
 * tools from Pi's MCP extension, `hive`) from the model; a caller that sets
 * `OPENWAGGLE_AUTOMATION_FIRST_PARTY_EXTENSIONS=1` keeps those tools so a QA run can drive them.
 * Codemode and tool search load either way. Automation also leaves the project's MCP files out,
 * so the app starts none of their servers (the repository's `.mcp.json` points one at each QA
 * CDP port); `OPENWAGGLE_AUTOMATION_PROJECT_MCP=1` connects them. Automation downloads no voice
 * model at startup; `OPENWAGGLE_AUTOMATION_VOICE_MODEL=1` downloads it as a first launch does.
 * No extension's `trusted.main` runs; `OPENWAGGLE_AUTOMATION_TRUSTED_MAIN=<folder>[,<folder>…]`
 * runs folder installs from exactly those absolute folders, in the app and its Session Host; a
 * packaged build ignores it (ADR 0102). Flags pass on as `1`, values as the caller gave them.
 */
export function electronEnvironment(
  lease: Pick<QaLease, 'automationIdentity' | 'metadata'>,
  callerEnvironment: NodeJS.ProcessEnv = process.env,
) {
  const home = qaHome(lease)
  return buildSafeElectronEnvironment({
    ELECTRON_ENABLE_LOGGING: '1',
    HOME: home.home,
    USERPROFILE: home.home,
    PI_CODING_AGENT_DIR: home.piAgentDir,
    OPENWAGGLE_AUTOMATION: '1',
    OPENWAGGLE_AUTOMATION_LEASE_TOKEN: lease.automationIdentity,
    OPENWAGGLE_AUTOMATION_PROJECT_PATH: lease.metadata.projectPath,
    OPENWAGGLE_DISABLE_SINGLE_INSTANCE: '1',
    OPENWAGGLE_USER_DATA_DIR: lease.metadata.profilePath,
    ...forwardedCallerVariables(scriptEnv(callerEnvironment)),
  })
}

/**
 * Electron switches for the dev app. Chromium's mock keychain (and Linux's basic password store)
 * keeps the app, and the Session Host it forwards the switches to, off the user's real credential
 * store: with the profile's HOME, macOS `safeStorage` otherwise blocks looking for a login
 * keychain there.
 */
export function electronQaLaunchArguments(
  port: number,
  platform: NodeJS.Platform = process.platform,
) {
  return [
    '--',
    '--use-mock-keychain',
    ...(platform === 'linux' ? ['--password-store=basic'] : []),
    `--remote-debugging-port=${port}`,
  ]
}

function startElectron(lease: QaLease) {
  // electron-vite's entry script runs on Node by its path, so no shell or `.cmd` shim is needed
  // on Windows.
  const invocation = electronDevInvocation('vite', electronQaLaunchArguments(lease.metadata.port), {
    environment: electronEnvironment(lease),
    projectRoot: lease.metadata.projectPath,
  })
  return spawn(invocation.command, [...invocation.args], {
    cwd: lease.metadata.projectPath,
    detached: process.platform !== 'win32',
    env: invocation.environment,
    stdio: 'inherit',
  })
}

function delay(milliseconds: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, milliseconds))
}

export function qaPageMatchesAutomationIdentity(url: string, automationIdentity: string) {
  return new URL(url).searchParams.get(AUTOMATION_IDENTITY_QUERY_PARAM) === automationIdentity
}

async function connectWhenReady(child: ChildProcess, automationIdentity: string, port: number) {
  const endpoint = `http://${QA_HOST}:${port}`
  const deadline = Date.now() + CDP_TIMEOUT_MS
  let browser: Browser | null = null

  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error('Electron exited before the hidden QA preload bridge became ready.')
    }
    try {
      browser ??= await chromium.connectOverCDP(endpoint)
      const pages = browser.contexts().flatMap((context) => context.pages())
      for (const page of pages) {
        const preloadReady = await page
          .evaluate(() => Reflect.has(globalThis, 'api'))
          .catch(() => false)
        if (!preloadReady) continue
        if (qaPageMatchesAutomationIdentity(page.url(), automationIdentity)) {
          return { browser, page }
        }
        throw new QaCdpIdentityError(
          `CDP port ${port} is owned by an Electron process with a different automation identity.`,
        )
      }
    } catch (error) {
      if (error instanceof QaCdpIdentityError) {
        await browser?.close().catch(() => undefined)
        throw error
      }
      // Electron or the renderer is not ready yet.
    }
    await delay(CDP_POLL_INTERVAL_MS)
  }
  await browser?.close().catch(() => undefined)
  throw new Error(`Timed out waiting for hidden Electron QA on ${endpoint}.`)
}

async function run() {
  // Read first: once the starter has died, the parent PID is the new parent's.
  const starterPid = process.ppid
  const projectPath = await fs.realpath(process.cwd())
  const projectStats = await fs.stat(projectPath)
  if (!projectStats.isDirectory()) throw new Error(`QA project is not a directory: ${projectPath}`)

  const lifetimeMinutes = qaLifetimeMinutes(process.env, process.stdin.isTTY)
  const releaseStartLock = await lockQaStart(projectPath)
  // The wait for the lock can be minutes; an app started for a starter that died meanwhile would
  // have nobody to use it.
  if (isQaLauncherOrphaned({ starterPid, currentParentPid: process.ppid, isProcessAlive })) {
    await releaseStartLock()
    throw new Error(`The process that started this launcher (PID ${starterPid}) is gone.`)
  }
  const lease = await acquireQaSlot(projectPath)
    .then(async (acquired) => {
      await prepareQaHome(acquired)
      return acquired
    })
    .catch(async (error: unknown) => {
      await releaseStartLock()
      throw error
    })
  const { port } = lease.metadata
  const child = startElectron(lease)
  const childExitPromise = observeElectronQaChildExit(child)
  let connection: QaConnection | null = null
  let evidenceCaptured = false
  // Held in an object because the signal handler, not this function's flow, starts the shutdown.
  const shutdownState: { promise: Promise<void> | null } = { promise: null }

  const captureEvidence = async () => {
    if (evidenceCaptured) return
    const screenshotPath = path.join(lease.metadata.artifactsPath, 'qa-final.png')
    await captureRequiredQaEvidence(connection?.page ?? null, screenshotPath)
    evidenceCaptured = true
    console.info(`[electron-qa] screenshot: ${screenshotPath}`)
  }
  const shutdown = () => {
    shutdownState.promise ??= completeElectronQaShutdown({
      captureEvidence: connection === null ? async () => undefined : captureEvidence,
      closeConnection: async () => connection?.browser.close(),
      stopChild: () => stopElectronQaChild(child),
      // The Host is detached from the Electron process group, so stopping the group leaves it
      // running with the profile's SQLite files open.
      stopSessionHost: () => stopElectronQaSessionHost(lease.metadata.profilePath),
    })
    return shutdownState.promise
  }

  const onSignal = () => {
    process.exitCode = 0
    void shutdown().catch((error: unknown) => {
      console.error('[electron-qa] shutdown failed', error)
      process.exitCode = 1
    })
  }
  // SIGHUP is a closed terminal: without a handler it kills the launcher and leaves the app.
  const stopSignals = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const
  for (const signal of stopSignals) process.once(signal, onSignal)
  const stopWatching = watchQaLauncher({
    lifetimeMinutes,
    parentPid: starterPid,
    currentParentPid: () => process.ppid,
    isProcessAlive,
    onStop: (reason) => {
      console.info(`[electron-qa] stopping: ${describeQaSelfStop(reason)}`)
      onSignal()
    },
  })

  const stopTakingRequests = watchQaStopRequests(lease, readQaLease, (request) => {
    console.info(`[electron-qa] stopping: ${describeQaStopRequest(request)}`)
    onSignal()
  })

  try {
    if (child.pid !== undefined) {
      startQaWatchdog(lease, child.pid, (error) => {
        // Without its watchdog, an app whose launcher is killed outright would run for good.
        console.error('[electron-qa] stopping: the watchdog could not start', error)
        onSignal()
        process.exitCode = 1
      })
    }
    connection = await Promise.race([
      connectWhenReady(child, lease.automationIdentity, port),
      childExitPromise.then(() => {
        throw new Error('Electron exited before the hidden QA preload bridge became ready.')
      }),
    ])
    await releaseStartLock()
    for (const line of qaReadyLines(lease, lifetimeMinutes)) console.info(`[electron-qa] ${line}`)
    const exitCode = await childExitPromise
    await shutdownState.promise
    if (process.exitCode === undefined) process.exitCode = exitCode
  } finally {
    await releaseStartLock().catch((error: unknown) => {
      console.error('[electron-qa] releasing the start lock failed', error)
    })
    stopWatching()
    for (const signal of stopSignals) process.removeListener(signal, onSignal)
    await shutdown().catch((error: unknown) => {
      console.error('[electron-qa] shutdown failed', error)
      process.exitCode = 1
    })
    // Requests are taken until here, so a stop asked during the shutdown still finds a launcher.
    stopTakingRequests()
    await releaseQaLease(lease)
  }
}

if (isInvokedDirectly(import.meta.url)) {
  void run().catch((error: unknown) => {
    console.error('[electron-qa] launch failed', error)
    process.exitCode = 1
  })
}
