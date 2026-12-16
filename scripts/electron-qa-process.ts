import { execFile, type ChildProcess } from 'node:child_process'

const TERMINATION_TIMEOUT_MS = 5_000
const PROCESS_GROUP_POLL_INTERVAL_MS = 100

function errorCode(error: unknown) {
  if (typeof error !== 'object' || error === null || !('code' in error)) return null
  return typeof error.code === 'string' ? error.code : null
}

function delay(milliseconds: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, milliseconds))
}

export function windowsTaskkillArguments(pid: number) {
  return ['/pid', String(pid), '/t', '/f']
}

function killWindowsProcessTree(pid: number) {
  return new Promise<void>((resolve, reject) => {
    execFile('taskkill.exe', windowsTaskkillArguments(pid), { windowsHide: true }, (error) =>
      error ? reject(error) : resolve(),
    )
  })
}

function signalProcessGroup(pid: number, signal: NodeJS.Signals) {
  try {
    process.kill(-pid, signal)
  } catch (error) {
    if (errorCode(error) !== 'ESRCH') throw error
  }
}

/** A POSIX process group by its leader's PID; on Windows, where there are none, the process. */
function isProcessGroupAlive(pid: number) {
  try {
    process.kill(process.platform === 'win32' ? pid : -pid, 0)
    return true
  } catch (error) {
    return errorCode(error) !== 'ESRCH'
  }
}

async function waitForProcessGroupExit(pid: number) {
  const deadline = Date.now() + TERMINATION_TIMEOUT_MS
  while (Date.now() < deadline) {
    if (!isProcessGroupAlive(pid)) return true
    await delay(PROCESS_GROUP_POLL_INTERVAL_MS)
  }
  return !isProcessGroupAlive(pid)
}

/**
 * Stops the Electron app by the PID of the process the launcher started, which leads its own
 * process group on POSIX. Taking a PID, not a child handle, lets the watchdog stop the app of a
 * launcher that is already dead.
 */
export async function stopElectronQaProcessGroup(pid: number) {
  if (!isProcessGroupAlive(pid)) return
  if (process.platform === 'win32') {
    await killWindowsProcessTree(pid)
    if (!(await waitForProcessGroupExit(pid))) {
      throw new Error('Electron QA process tree remained alive after taskkill.')
    }
    return
  }
  signalProcessGroup(pid, 'SIGTERM')
  if (await waitForProcessGroupExit(pid)) return
  signalProcessGroup(pid, 'SIGKILL')
  if (!(await waitForProcessGroupExit(pid))) {
    throw new Error('Electron QA process group did not exit after SIGKILL.')
  }
}

export async function stopElectronQaChild(child: ChildProcess) {
  // A child that never started has no PID. On Windows nothing outlives an exited child under its
  // PID, which may already be another process's; a POSIX group can outlive its leader.
  const exited = child.exitCode !== null || child.signalCode !== null
  if (!child.pid || (process.platform === 'win32' && exited)) return
  await stopElectronQaProcessGroup(child.pid)
}

/**
 * Asks a launcher, by PID, to stop. POSIX sends SIGTERM, which the launcher answers with its own
 * shutdown. Windows has no signal a process can handle, so its whole tree is killed and the caller
 * recovers the lease the launcher could not release.
 */
export async function terminateQaLauncher(pid: number) {
  if (process.platform === 'win32') {
    await killWindowsProcessTree(pid)
    return
  }
  try {
    process.kill(pid, 'SIGTERM')
  } catch (error) {
    if (errorCode(error) !== 'ESRCH') throw error
  }
}

export function observeElectronQaChildExit(child: ChildProcess) {
  if (child.exitCode !== null) return Promise.resolve(child.exitCode)
  if (child.signalCode !== null) return Promise.resolve(1)
  return new Promise<number>((resolve, reject) => {
    child.once('error', reject)
    child.once('exit', (code) => resolve(code ?? 1))
  })
}
