/**
 * How `dev:debug:stop` asks a hidden QA launcher to stop: with a file in the launcher's lease
 * directory, never with a signal to the PID the lease names. After a reboot, or once a launcher
 * was killed, that PID can belong to any process, and signalling it would stop something
 * unrelated (its whole tree on Windows, which has no signal a process can handle).
 *
 * The launcher removes the file when it sees it, which tells the requester a launcher is there,
 * and then shuts down as it does on `SIGTERM`. A request nobody removes was never seen by a
 * launcher: the lease is abandoned.
 *
 * The file holds the profile path of the lease it is for, which no two leases share. A lease
 * directory is found by its port, so a request written just as one launcher released the port and
 * the next took it lands in the next one's lease; that launcher removes it and keeps running.
 */
import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { QaLease, readQaLease } from './electron-qa-lease'

const STOP_REQUEST_FILE = 'stop-requested'
const WATCH_INTERVAL_MS = 500

function isMissing(error: unknown) {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT'
}

/**
 * Leaves the request for the launcher of the lease `profilePath` names. False when the lease
 * directory is already gone. The file is renamed into place: a launcher that read it between its
 * creation and its content would find no profile path, and remove it as another lease's.
 */
export async function requestQaStop(leaseDirectory: string, profilePath: string) {
  const draft = path.join(leaseDirectory, `${STOP_REQUEST_FILE}.${randomUUID()}.tmp`)
  try {
    await fs.writeFile(draft, profilePath)
    await fs.rename(draft, path.join(leaseDirectory, STOP_REQUEST_FILE))
    return true
  } catch (error) {
    if (isMissing(error)) return false
    throw error
  }
}

/** Whether a request is still waiting for a launcher. One in a removed lease is not. */
export async function isQaStopRequestPending(leaseDirectory: string) {
  try {
    await fs.stat(path.join(leaseDirectory, STOP_REQUEST_FILE))
    return true
  } catch (error) {
    if (isMissing(error)) return false
    throw error
  }
}

export type QaStopRequest = 'requested' | 'lease-lost'

export function describeQaStopRequest(request: QaStopRequest) {
  return request === 'requested'
    ? '`bun run dev:debug:stop` asked it to'
    : 'its lease is gone, so something took this launcher for a dead one'
}

/**
 * The launcher's check. It takes the request by removing the file, and stops only for one that
 * names its own lease. It also reports a lease that is gone or another launcher's: whoever
 * removed it took this launcher for dead, and an app without a lease could never be found or
 * stopped again.
 */
export async function takeQaStopRequest(
  lease: Pick<QaLease, 'directory' | 'metadata'>,
  readLease: typeof readQaLease,
) {
  const current = await readLease(lease.metadata.port)
  if (current === null || current.metadata.profilePath !== lease.metadata.profilePath) {
    return 'lease-lost'
  }
  const requestPath = path.join(lease.directory, STOP_REQUEST_FILE)
  try {
    const requestedFor = await fs.readFile(requestPath, 'utf8')
    await fs.rm(requestPath)
    return requestedFor === lease.metadata.profilePath ? 'requested' : null
  } catch (error) {
    if (isMissing(error)) return null
    throw error
  }
}

/**
 * Calls `onStop` once when the launcher is asked to stop or has lost its lease, and keeps taking
 * requests after that: a second `dev:debug:stop` during the shutdown must still find a launcher.
 * Returns the function that ends the watch, for just before the launcher releases its lease.
 */
export function watchQaStopRequests(
  lease: Pick<QaLease, 'directory' | 'metadata'>,
  readLease: typeof readQaLease,
  onStop: (request: QaStopRequest) => void,
  intervalMs = WATCH_INTERVAL_MS,
) {
  const state = { checking: false, reported: false }
  const timer = setInterval(() => {
    if (state.checking) return
    state.checking = true
    void takeQaStopRequest(lease, readLease)
      .then((request) => {
        if (request === null || state.reported) return
        state.reported = true
        onStop(request)
      })
      .catch((error: unknown) => {
        // One failed read must not stop a running app; the next check reads again.
        console.error('[electron-qa] checking for a stop request failed', error)
      })
      .finally(() => {
        state.checking = false
      })
  }, intervalMs)
  // The watch must never be what keeps the launcher alive.
  timer.unref()
  return () => clearInterval(timer)
}
