/**
 * Stops hidden QA apps and proves they are gone. `bun run dev:debug:stop <port>` stops the app on
 * one port; `--all` stops every app started from this checkout. It exits 0 only when the launcher
 * has exited, its lease is gone and nothing listens on the port.
 */
import fs from 'node:fs/promises'
import { isProcessAlive, QaSlotBusyError, readQaLease } from './electron-qa-lease'
import { terminateQaLauncher } from './electron-qa-process'
import { reapQaApp } from './electron-qa-reap'
import { assertQaPortAvailable, QA_SLOTS, qaPortCandidates } from './electron-qa-slot'
import { isInvokedDirectly } from './support/direct-invocation'

/** The launcher's own shutdown takes a final screenshot (up to 30 s) and stops the Session Host. */
const STOP_TIMEOUT_MS = 90_000
const POLL_INTERVAL_MS = 250
const USAGE_EXIT_CODE = 2
const FIRST_ARGUMENT_INDEX = 2
const USAGE = 'Usage: bun run dev:debug:stop <port> | --all'

interface StopQaAppDependencies {
  readonly readLease: typeof readQaLease
  readonly isProcessAlive: (pid: number) => boolean
  readonly terminate: (pid: number) => Promise<void>
  readonly reap: (input: { leaseDirectory: string; profilePath: string }) => Promise<void>
  readonly isPortFree: (port: number) => Promise<boolean>
  readonly timeoutMs: number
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
  terminate: terminateQaLauncher,
  reap: reapQaApp,
  isPortFree: isQaPortFree,
  timeoutMs: STOP_TIMEOUT_MS,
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
  const { launcherPid } = lease.metadata
  if (dependencies.isProcessAlive(launcherPid)) {
    await dependencies.terminate(launcherPid)
    const stopped = await waitUntil(
      () => !dependencies.isProcessAlive(launcherPid),
      dependencies.timeoutMs,
    )
    if (!stopped) {
      throw new Error(`Launcher PID ${launcherPid} on port ${port} did not stop.`)
    }
  }
  // A launcher that stopped cleanly removed its lease and profile. One that was killed left them,
  // and a Session Host: its watchdog clears those, and this does when the watchdog is gone too.
  await dependencies.reap({
    leaseDirectory: lease.directory,
    profilePath: lease.metadata.profilePath,
  })
  if (await waitUntil(() => dependencies.isPortFree(port), dependencies.timeoutMs)) {
    return `stopped the hidden QA app on port ${port}`
  }
  const successor = await dependencies.readLease(port)
  if (successor !== null && successor.metadata.launcherPid !== launcherPid) {
    return `stopped the hidden QA app on port ${port}; launcher PID ${successor.metadata.launcherPid} took the port since`
  }
  throw new Error(
    `Launcher PID ${launcherPid} stopped, but port ${port} is still in use: its Electron app outlived it. ${findListener(port)}`,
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
