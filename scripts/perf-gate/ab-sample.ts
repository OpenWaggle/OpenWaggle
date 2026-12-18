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
import { type AppMemory, appMemory, AppProcessTracker } from '../bench/app-processes'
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

function memory(app: InstalledElectronApp, processes: AppProcessTracker) {
  const sampled: AppMemory = appMemory(processes.observe(), [app.installRoot])
  const byRole: Record<string, number> = {}
  for (const [role, total] of Object.entries(sampled.byRole)) byRole[role] = total.rssBytes
  return { rssBytes: sampled.rssBytes, processCount: sampled.processCount, byRole }
}

/**
 * Whether the Host still runs, in either launch shape (`session-host-command-line.ts`). One this
 * misses is killed before it exits: it leaves its socket, the warm launch then skips the Host
 * prelaunch (`host-socket-present`), and warm backend-ready reads about 70 to 100 ms slower
 * (PR #640, measured with main's harness on a Host started as Node).
 */
function hostRunning(processes: AppProcessTracker) {
  return processes.observe().some((row) => isSessionHostCommandLine(row.command))
}

/** Quits the window, stops the Host and waits for it to exit, then kills what is left of the app. */
async function stop(
  app: InstalledElectronApp,
  profile: ScratchProfile,
  launched: Launched,
  processes: AppProcessTracker,
) {
  // The Host is the window's child only while the window runs: find it before the window quits.
  processes.observeOrLast()
  launched.inspector.close()
  await launched.browser.close().catch(() => undefined)
  await stopElectronApp(launched.started)
  await runAppCli(app, profile, ['host', 'stop'], CLI_TIMEOUT_MS).catch(() => undefined)
  await waitUntil(
    'the Session Host to exit',
    HOST_EXIT_TIMEOUT_MS,
    async () => !hostRunning(processes),
  ).catch(() => undefined)
  killProcesses(processes.observeOrLast())
}

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Measures one sample of `app` in `root`; `idleMs` is the wait before each memory reading. */
export async function measureSample(input: {
  readonly app: InstalledElectronApp
  readonly build: string
  readonly order: number
  readonly root: string
  readonly idleMs: number
}) {
  const { app } = input
  const profile = createScratchProfile(
    path.join(input.root, `${String(input.order)}-${input.build}`),
  )
  const project = path.join(profile.root, 'project')
  fs.mkdirSync(project, { recursive: true })
  fs.writeFileSync(path.join(project, 'README.md'), '# Performance Gate project\n')
  const provider = await startBenchFakeProvider()
  await configureFakeProvider(profile.piAgentDir, provider.baseUrl)
  const processes = new AppProcessTracker()
  try {
    const cold = await launchUntilChatReady(app, profile, processes)
    let idle: MemorySample
    let afterTurn: MemorySample
    let turnMs: number
    try {
      await delay(input.idleMs)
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
      afterTurn = memory(app, processes)
    } finally {
      await stop(app, profile, cold, processes)
    }
    const warm = await launchUntilChatReady(app, profile, processes)
    await stop(app, profile, warm, processes)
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
    killProcesses(processes.observeOrLast())
    await provider.close()
    fs.rmSync(profile.root, { recursive: true, force: true })
  }
}
