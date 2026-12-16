/**
 * Stops hidden QA apps and proves they are gone. `bun run dev:debug:stop <port>` stops the app on
 * one port; `--all` stops every app started from this checkout. It exits 0 only when the app's
 * lease is gone and nothing listens on the port, or another launcher has taken it since.
 *
 * It never signals the PID a lease names: see `electron-qa-stop-request.ts`.
 */
import fs from 'node:fs/promises'
import { isProcessAlive, QaSlotBusyError, readQaLease } from './electron-qa-lease'
import { reapQaApp } from './electron-qa-reap'
import { assertQaPortAvailable, QA_SLOTS, qaPortCandidates } from './electron-qa-slot'
import { isQaStopRequestPending, requestQaStop } from './electron-qa-stop-request'
import { isInvokedDirectly } from './support/direct-invocation'

/** The launcher's own shutdown takes a final screenshot (up to 30 s) and stops the Session Host. */
const STOP_TIMEOUT_MS = 90_000
/** A launcher looks for a request twice a second; a busy machine can delay that by seconds. */
const ACKNOWLEDGE_TIMEOUT_MS = 15_000
/**
 * A killed launcher's watchdog notices within a second and holds the Electron PID, which a lease
 * does not. Clearing the lease before the watchdog looks would send it away with the app running.
 */
const WATCHDOG_HEAD_START_MS = 5_000
const POLL_INTERVAL_MS = 250
const USAGE_EXIT_CODE = 2
const FIRST_ARGUMENT_INDEX = 2
const USAGE = 'Usage: bun run dev:debug:stop <port> | --all'

interface StopQaAppDependencies {
  readonly readLease: typeof readQaLease
  readonly isProcessAlive: (pid: number) => boolean
  readonly requestStop: (leaseDirectory: string, profilePath: string) => Promise<boolean>
  readonly isRequestPending: (leaseDirectory: string) => Promise<boolean>
  readonly reap: (input: { leaseDirectory: string; profilePath: string }) => Promise<void>
  readonly isPortFree: (port: number) => Promise<boolean>
  readonly timeoutMs: number
  readonly acknowledgeTimeoutMs: number
  readonly watchdogHeadStartMs: number
}

async function isQaPortFree(port: number) {
  try {
    await assertQaPortAvailable(port)
    return true
  } catch (error) {
    if (error instanceof QaSlotBusyError) return false
    throw error
  }
}

const defaultDependencies: StopQaAppDependencies = {
  readLease: readQaLease,
  isProcessAlive,
  requestStop: requestQaStop,
  isRequestPending: isQaStopRequestPending,
  reap: reapQaApp,
  isPortFree: isQaPortFree,
  timeoutMs: STOP_TIMEOUT_MS,
  acknowledgeTimeoutMs: ACKNOWLEDGE_TIMEOUT_MS,
  watchdogHeadStartMs: WATCHDOG_HEAD_START_MS,
}

function delay(milliseconds: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, milliseconds))
}

async function waitUntil(condition: () => boolean | Promise<boolean>, timeoutMs: number) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await condition()) return true
    await delay(POLL_INTERVAL_MS)
  }
  return condition()
}

function findListener(port: number) {
  return `Find it with \`lsof -nP -iTCP:${port} -sTCP:LISTEN\`.`
}

/**
 * Asks the lease's launcher to stop and waits for it. Returns `unanswered` when nothing took the
 * request: the PID the lease names is alive, but it is another process (the lease outlived a
 * reboot, or its launcher was killed and the PID reused) or a launcher that is stuck.
 */
async function askLauncherToStop(
  lease: NonNullable<Awaited<ReturnType<typeof readQaLease>>>,
  dependencies: StopQaAppDependencies,
) {
  const { launcherPid, port, profilePath } = lease.metadata
  const leaseReleased = async () => {
    const current = await dependencies.readLease(port)
    return current === null || current.metadata.profilePath !== profilePath
  }
  if (dependencies.isProcessAlive(launcherPid)) {
    if (!(await dependencies.requestStop(lease.directory, profilePath))) return 'gone'
    const taken = await waitUntil(
      async () => !(await dependencies.isRequestPending(lease.directory)),
      dependencies.acknowledgeTimeoutMs,
    )
    if (!taken) return 'unanswered'
    const released = await waitUntil(
      async () => !dependencies.isProcessAlive(launcherPid) || (await leaseReleased()),
      dependencies.timeoutMs,
    )
    if (!released) throw new Error(`Launcher PID ${launcherPid} on port ${port} did not stop.`)
  }
  // The launcher is dead. If it still holds its lease it was killed, and its watchdog comes first.
  await waitUntil(leaseReleased, dependencies.watchdogHeadStartMs)
  return 'gone'
}

/**
 * Stops the hidden QA app on one port and returns what happened. Throws when something is left:
 * a launcher that would not stop, or a port still in use after it did.
 */
export async function stopQaApp(
  port: number,
  dependencies: StopQaAppDependencies = defaultDependencies,
) {
  const lease = await dependencies.readLease(port)
  if (lease === null) {
    if (await dependencies.isPortFree(port)) return `nothing runs on port ${port}`
    throw new Error(
      `Port ${port} is in use, but no hidden QA launcher holds it. ${findListener(port)}`,
    )
  }
  const { launcherPid, profilePath } = lease.metadata
  const launcher = await askLauncherToStop(lease, dependencies)
  // A launcher that stopped cleanly removed its lease and profile. One that was killed left them,
  // and a Session Host: its watchdog clears those, and this does when the watchdog is gone too.
  // A lease another launcher took meanwhile is not this one's to clear.
  await dependencies
    .reap({ leaseDirectory: lease.directory, profilePath })
    .catch((error: unknown) => {
      if (!(error instanceof QaSlotBusyError)) throw error
    })
  const successor = async () => {
    const current = await dependencies.readLease(port)
    return current !== null && current.metadata.profilePath !== profilePath ? current : null
  }
  await waitUntil(
    async () => (await successor()) !== null || (await dependencies.isPortFree(port)),
    dependencies.timeoutMs,
  )
  const next = await successor()
  if (next !== null) {
    return `stopped the hidden QA app on port ${port}; launcher PID ${next.metadata.launcherPid} took the port since`
  }
  if (await dependencies.isPortFree(port)) {
    return launcher === 'unanswered'
      ? `removed an abandoned lease on port ${port}: PID ${launcherPid} did not answer as its launcher`
      : `stopped the hidden QA app on port ${port}`
  }
  throw new Error(
    launcher === 'unanswered'
      ? `PID ${launcherPid} did not answer as the launcher of port ${port}, so its lease was removed, but the port is still in use. ${findListener(port)}`
      : `Launcher PID ${launcherPid} stopped, but port ${port} is still in use: its Electron app outlived it. ${findListener(port)}`,
  )
}

/** The ports whose hidden QA app was started from this checkout. */
export async function qaPortsOfProject(
  projectPath: string,
  ports: readonly number[],
  readLease: typeof readQaLease = readQaLease,
) {
  const leases = await Promise.all(ports.map((port) => readLease(port)))
  return leases.flatMap((lease) =>
    lease !== null && lease.metadata.projectPath === projectPath ? [lease.metadata.port] : [],
  )
}

function parsePort(argument: string) {
  const port = Number(argument)
  return Number.isInteger(port) && port > 0 ? port : null
}

async function run(argument: string | undefined) {
  if (argument === '--all') {
    const projectPath = await fs.realpath(process.cwd())
    const known = [...new Set([...QA_SLOTS.map((slot) => slot.port), ...qaPortCandidates()])]
    const ports = await qaPortsOfProject(projectPath, known)
    if (ports.length === 0) {
      console.info('[electron-qa] no hidden QA app was started from this checkout')
      return
    }
    // Every app gets its stop, even when an earlier one fails.
    const failures: string[] = []
    for (const port of ports) {
      try {
        console.info(`[electron-qa] ${await stopQaApp(port)}`)
      } catch (error) {
        failures.push(error instanceof Error ? error.message : String(error))
      }
    }
    if (failures.length > 0) throw new Error(failures.join('\n'))
    return
  }
  const port = argument === undefined ? null : parsePort(argument)
  if (port === null) {
    console.error(USAGE)
    process.exitCode = USAGE_EXIT_CODE
    return
  }
  console.info(`[electron-qa] ${await stopQaApp(port)}`)
}

if (isInvokedDirectly(import.meta.url)) {
  void run(process.argv[FIRST_ARGUMENT_INDEX]).catch((error: unknown) => {
    console.error('[electron-qa] stop failed:', error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
}
