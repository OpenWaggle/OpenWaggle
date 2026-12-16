/**
 * The hidden QA launcher's watchdog. The launcher starts it detached, in its own process group,
 * with one JSON argument, and it does nothing while the launcher lives. When the launcher is gone
 * and still holds its lease, it died without its own shutdown (SIGKILL, a crash), so the watchdog
 * stops the app, its Session Host and removes the profile and lease. It always exits once the
 * launcher has.
 *
 * It idles for as long as the app runs, so it loads nothing until the launcher is gone: the lease
 * and cleanup modules are imported then, and the job is checked with plain guards.
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { QaLease, readQaLease } from './electron-qa-lease'
import type { reapQaApp } from './electron-qa-reap'
import { isInvokedDirectly } from './support/direct-invocation'

const POLL_INTERVAL_MS = 1_000
const JOB_ARGUMENT_INDEX = 2

export interface QaWatchdogJob {
  readonly launcherPid: number
  readonly electronPid: number
  readonly port: number
  /** Where the watchdog says what it did; it has no terminal. */
  readonly logPath: string
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0
}

function isQaWatchdogJob(value: unknown): value is QaWatchdogJob {
  if (typeof value !== 'object' || value === null) return false
  return (
    'launcherPid' in value &&
    isPositiveInteger(value.launcherPid) &&
    'electronPid' in value &&
    isPositiveInteger(value.electronPid) &&
    'port' in value &&
    isPositiveInteger(value.port) &&
    'logPath' in value &&
    typeof value.logPath === 'string'
  )
}

export function parseQaWatchdogJob(argument: string | undefined) {
  if (argument === undefined) throw new Error('The QA watchdog needs its job as one JSON argument.')
  const job: unknown = JSON.parse(argument)
  if (!isQaWatchdogJob(job)) throw new Error('The QA watchdog job is invalid.')
  return job
}

const WATCHDOG_ENTRY = fileURLToPath(import.meta.url)

/**
 * Starts the watchdog that stops the app if this launcher is killed outright. It is detached, in
 * its own process group, so whatever kills the launcher's group leaves it running.
 */
export function startQaWatchdog(lease: Pick<QaLease, 'metadata'>, electronPid: number) {
  const job = {
    launcherPid: process.pid,
    electronPid,
    port: lease.metadata.port,
    logPath: path.join(lease.metadata.artifactsPath, 'qa-watchdog.log'),
  } satisfies QaWatchdogJob
  spawn(process.execPath, [WATCHDOG_ENTRY, JSON.stringify(job)], {
    detached: true,
    stdio: 'ignore',
  }).unref()
}

interface QaWatchdogDependencies {
  readonly isProcessAlive: (pid: number) => boolean
  readonly wait: (milliseconds: number) => Promise<void>
  readonly readLease: typeof readQaLease
  readonly reap: typeof reapQaApp
}

function isProcessAlive(pid: number) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // EPERM is another user's live process; only ESRCH says it is gone.
    return !(error instanceof Error && 'code' in error && error.code === 'ESRCH')
  }
}

const defaultDependencies: QaWatchdogDependencies = {
  isProcessAlive,
  wait: (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
  readLease: async (port) => (await import('./electron-qa-lease')).readQaLease(port),
  reap: async (input) => (await import('./electron-qa-reap')).reapQaApp(input),
}

/**
 * Waits for the launcher to exit, then reaps its app when the launcher left it behind. Returns
 * which happened.
 */
export async function watchQaLauncherExit(
  job: QaWatchdogJob,
  dependencies: QaWatchdogDependencies = defaultDependencies,
) {
  while (dependencies.isProcessAlive(job.launcherPid)) {
    await dependencies.wait(POLL_INTERVAL_MS)
  }
  const lease = await dependencies.readLease(job.port)
  // A clean shutdown released the lease, and another launcher may hold the port by now.
  if (lease === null || lease.metadata.launcherPid !== job.launcherPid) return 'released'
  await dependencies.reap({
    leaseDirectory: lease.directory,
    profilePath: lease.metadata.profilePath,
    electronPid: job.electronPid,
  })
  return 'reaped'
}

async function run() {
  const job = parseQaWatchdogJob(process.argv[JOB_ARGUMENT_INDEX])
  const log = (line: string) =>
    fs.appendFile(job.logPath, `${new Date().toISOString()} ${line}\n`).catch(() => undefined)
  try {
    if ((await watchQaLauncherExit(job)) === 'reaped') {
      await log(
        `launcher PID ${job.launcherPid} died without stopping its app on port ${job.port}; stopped the app and its Session Host and removed the profile`,
      )
    }
  } catch (error) {
    await log(`cleanup after launcher PID ${job.launcherPid} failed: ${String(error)}`)
    process.exitCode = 1
  }
}

if (isInvokedDirectly(import.meta.url)) void run()
