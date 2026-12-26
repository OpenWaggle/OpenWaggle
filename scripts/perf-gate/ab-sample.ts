/**
 * One A/B sample of a built OpenWaggle (scripts/perf-gate/ab-run.ts), on a new scratch profile:
 *
 * 1. a cold launch (new profile, empty compile cache) until the chat is ready;
 * 2. idle, then the resident memory of every app process by role (scripts/bench/app-processes.ts);
 * 3. one turn against a local fake provider through `openwaggle run`, shown in the window;
 * 4. idle, then memory again;
 * 5. quit, then a warm launch of the same profile until the chat is ready, and quit.
 *
 * The app runs on its checkout's Electron, so its processes are the ones the launch started
 * (`AppProcessTracker`), never every process that names the checkout or runs that Electron: a
 * shell working in the checkout, its development app and its tests are not measured or stopped.
 */
import fs from 'node:fs'
import path from 'node:path'
import { configureFakeProvider, FAKE_MODEL_REFERENCE } from '../perf/lib/fake-openai-provider'
import { type AppMemory, appMemory } from '../bench/app-processes'
import { AppProcessTracker } from '../bench/app-process-tracker'
import { proveFakeProviderRun, startBenchFakeProvider, waitUntil } from '../bench/app-proof'
import {
  createScratchProfile,
  type InstalledElectronApp,
  killProcesses,
  runAppCli,
  type ScratchProfile,
  stopElectronApp,
} from '../bench/electron-installed-app'
import { type Launched, type LaunchTimings, launchUntilChatReady } from './ab-launch'
import { isSessionHostCommandLine } from '../bench/session-host-command-line'

const CLI_TIMEOUT_MS = 180_000
const HOST_EXIT_TIMEOUT_MS = 15_000
const TURN_TIMEOUT_MS = 120_000
const PROFILE_CLEANUP_ATTEMPTS = 10
const PROFILE_CLEANUP_RETRY_BASE_MS = 200
const FIRST_ATTEMPT = 1
const HOST_LOG_FILE_PATTERN = /^openwaggle-host-.*\.log$/u
const HOST_LISTENING_PID_PATTERN = /Session Host listening\s+\{[^}]*"processId":(\d+)/gu
const TRANSIENT_REMOVE_CODES = new Set(['EBUSY', 'EPERM', 'EACCES', 'ENOTEMPTY'])

export interface MemorySample {
  readonly rssBytes: number
  readonly processCount: number
  readonly byRole: Readonly<Record<string, number>>
}

export interface AbSample {
  readonly build: string
  readonly order: number
  readonly cold: LaunchTimings
  readonly warm: LaunchTimings
  readonly idle: MemorySample
  readonly afterTurn: MemorySample
  readonly turnMs: number
}

/** Where one sample's scratch profile lives; retries get their own folder so nothing collides. */
export function sampleProfileDirectory(
  root: string,
  input: { readonly order: number; readonly build: string; readonly attempt?: number },
) {
  const attempt = input.attempt ?? FIRST_ATTEMPT
  const base = `${String(input.order)}-${input.build}`
  return path.join(root, attempt <= FIRST_ATTEMPT ? base : `${base}-attempt-${String(attempt)}`)
}

/**
 * Process ids of Session Hosts that logged startup in `userDataDir`. On Windows the GUI starts
 * the Host through a short-lived PowerShell helper that exits at once, so the Host's parent pid
 * is no longer the window and ancestry tracking alone never sees it.
 */
export function readProfileSessionHostPids(userDataDir: string) {
  const logsDirectory = path.join(userDataDir, 'logs')
  let entries: string[]
  try {
    entries = fs.readdirSync(logsDirectory)
  } catch {
    return []
  }
  const pids = new Set<number>()
  for (const name of entries) {
    if (!HOST_LOG_FILE_PATTERN.test(name)) continue
    let content: string
    try {
      content = fs.readFileSync(path.join(logsDirectory, name), 'utf8')
    } catch {
      continue
    }
    for (const match of content.matchAll(HOST_LISTENING_PID_PATTERN)) {
      const pid = Number(match[1])
      if (Number.isInteger(pid) && pid > 0) pids.add(pid)
    }
  }
  return [...pids]
}

function comparablePath(value: string) {
  return value.replaceAll('\\', '/').toLowerCase()
}

/**
 * Adds any newly logged Session Host from `userDataDir`'s logs to `processes`, verified against
 * both the Host command shape and this build's `installRoot`. `seenPids` keeps an already-stopped
 * Host pid from an earlier launch in the same sample from ever being followed again if reused.
 */
export function followProfileSessionHosts(
  processes: AppProcessTracker,
  userDataDir: string,
  installRoot: string,
  seenPids: Set<number>,
) {
  const expectedRoot = comparablePath(installRoot)
  for (const pid of readProfileSessionHostPids(userDataDir)) {
    if (seenPids.has(pid)) continue
    processes.followIfMatching(
      pid,
      (row) =>
        isSessionHostCommandLine(row.command) &&
        (expectedRoot === '' || comparablePath(row.command).includes(expectedRoot)),
      () => seenPids.add(pid),
    )
  }
}

function isTransientRemoveError(error: unknown) {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof error.code === 'string' &&
    TRANSIENT_REMOVE_CODES.has(error.code)
  )
}

/**
 * Removes `directory`, retrying transient Windows file-lock errors (`EBUSY`, `EPERM`, `EACCES`,
 * `ENOTEMPTY`) while exiting processes or antivirus scans finish releasing handles.
 */
export async function removeProfileDirectory(
  directory: string,
  options: {
    readonly remove?: (target: string) => void
    readonly onLocked?: () => void
    readonly wait?: (ms: number) => Promise<void>
    readonly maxAttempts?: number
    readonly retryBaseMs?: number
  } = {},
) {
  const remove =
    options.remove ?? ((target: string) => fs.rmSync(target, { recursive: true, force: true }))
  const wait = options.wait ?? delay
  const maxAttempts = options.maxAttempts ?? PROFILE_CLEANUP_ATTEMPTS
  const retryBaseMs = options.retryBaseMs ?? PROFILE_CLEANUP_RETRY_BASE_MS
  for (let attempt = 1; ; attempt += 1) {
    try {
      remove(directory)
      return
    } catch (error) {
      if (!isTransientRemoveError(error) || attempt >= maxAttempts) throw error
      options.onLocked?.()
      await wait(retryBaseMs * attempt)
    }
  }
}

function memory(app: InstalledElectronApp, processes: AppProcessTracker) {
  const sampled: AppMemory = appMemory(processes.observe(), [app.installRoot])
  const byRole: Record<string, number> = {}
  for (const [role, total] of Object.entries(sampled.byRole)) byRole[role] = total.rssBytes
  return { rssBytes: sampled.rssBytes, processCount: sampled.processCount, byRole }
}

/** Whether a Session Host is among the processes the launch started. */
export function hostRunning(processes: AppProcessTracker) {
  return processes.observe().some((row) => isSessionHostCommandLine(row.command))
}

/** Quits the window, stops the Host and waits for it to exit, then kills what is left of the app. */
async function stop(
  app: InstalledElectronApp,
  profile: ScratchProfile,
  launched: Launched,
  processes: AppProcessTracker,
  seenHostPids: Set<number>,
) {
  // The Host is the window's child only while the window runs (and on Windows its PowerShell
  // launcher already exited): find it from ancestry and this profile's Host log before quitting.
  followProfileSessionHosts(processes, profile.userData, app.installRoot, seenHostPids)
  processes.observeOrLast()
  launched.inspector.close()
  await launched.browser.close().catch(() => undefined)
  await stopElectronApp(launched.started)
  await runAppCli(app, profile, ['host', 'stop'], CLI_TIMEOUT_MS).catch(() => undefined)
  await waitUntil('the Session Host to exit', HOST_EXIT_TIMEOUT_MS, async () => {
    followProfileSessionHosts(processes, profile.userData, app.installRoot, seenHostPids)
    return !hostRunning(processes)
  }).catch(() => undefined)
  followProfileSessionHosts(processes, profile.userData, app.installRoot, seenHostPids)
  killProcesses(processes.observeOrLast())
}

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Measures one sample of `app` in `root`; `idleMs` is the wait before each memory reading. */
export async function measureSample(input: {
  readonly app: InstalledElectronApp
  readonly build: string
  readonly order: number
  readonly attempt?: number
  readonly root: string
  readonly idleMs: number
}) {
  const { app } = input
  const profile = createScratchProfile(sampleProfileDirectory(input.root, input))
  const project = path.join(profile.root, 'project')
  fs.mkdirSync(project, { recursive: true })
  fs.writeFileSync(path.join(project, 'README.md'), '# Performance Gate project\n')
  const provider = await startBenchFakeProvider()
  await configureFakeProvider(profile.piAgentDir, provider.baseUrl)
  const processes = new AppProcessTracker()
  const seenHostPids = new Set<number>()
  try {
    const cold = await launchUntilChatReady(app, profile, processes)
    let idle: MemorySample
    let afterTurn: MemorySample
    let turnMs: number
    try {
      await delay(input.idleMs)
      followProfileSessionHosts(processes, profile.userData, app.installRoot, seenHostPids)
      idle = memory(app, processes)
      const turn = await proveFakeProviderRun({
        cli: (args) => runAppCli(app, profile, args, CLI_TIMEOUT_MS),
        page: cold.page,
        project,
        model: FAKE_MODEL_REFERENCE,
        timeoutMs: TURN_TIMEOUT_MS,
      })
      turnMs = turn.runMs
      await delay(input.idleMs)
      followProfileSessionHosts(processes, profile.userData, app.installRoot, seenHostPids)
      afterTurn = memory(app, processes)
    } finally {
      await stop(app, profile, cold, processes, seenHostPids)
    }
    const warm = await launchUntilChatReady(app, profile, processes)
    await stop(app, profile, warm, processes, seenHostPids)
    return {
      build: input.build,
      order: input.order,
      cold: cold.timings,
      warm: warm.timings,
      idle,
      afterTurn,
      turnMs,
    }
  } finally {
    // What a launch that failed left running: its Host, which the launch found before it quit.
    followProfileSessionHosts(processes, profile.userData, app.installRoot, seenHostPids)
    killProcesses(processes.observeOrLast())
    await provider.close()
    // Never throw out of `finally`: masking an earlier launch failure with a Windows `EBUSY` hides
    // the real error, and a lingering temp folder after a measured sample must not abort the run.
    try {
      await removeProfileDirectory(profile.root, {
        onLocked: () => {
          followProfileSessionHosts(processes, profile.userData, app.installRoot, seenHostPids)
          killProcesses(processes.observeOrLast())
        },
      })
    } catch (cleanupError) {
      console.warn(
        `perf-gate: could not remove scratch profile ${profile.root}: ${String(cleanupError)}`,
      )
    }
  }
}
