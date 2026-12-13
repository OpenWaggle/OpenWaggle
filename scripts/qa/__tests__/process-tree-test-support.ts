import type { ChildProcess } from 'node:child_process'
import fs from 'node:fs/promises'
import { childProcessFixture } from '../../test-support/child-process-fixtures'

const PROCESS_READINESS_TIMEOUT_MS = 5_000
const PROCESS_READINESS_POLL_INTERVAL_MS = 10

export interface ProcessIdentity {
  readonly descendantPid: number
  readonly processGroupId: number
}

function errorCode(error: unknown) {
  if (typeof error !== 'object' || error === null || !('code' in error)) return null
  return typeof error.code === 'string' ? error.code : null
}

export function processExists(pid: number) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    if (errorCode(error) === 'ESRCH') return false
    throw error
  }
}

export function processGroupExists(processGroupId: number) {
  try {
    process.kill(-processGroupId, 0)
    return true
  } catch (error) {
    if (errorCode(error) === 'ESRCH') return false
    throw error
  }
}

function assertProcessIdentity(value: unknown): asserts value is ProcessIdentity {
  if (
    typeof value !== 'object' ||
    value === null ||
    !('descendantPid' in value) ||
    !('processGroupId' in value) ||
    typeof value.descendantPid !== 'number' ||
    typeof value.processGroupId !== 'number' ||
    !Number.isSafeInteger(value.descendantPid) ||
    !Number.isSafeInteger(value.processGroupId) ||
    value.descendantPid <= 0 ||
    value.processGroupId <= 0
  ) {
    throw new Error('Process readiness identity was invalid.')
  }
}

export async function waitForProcessIdentity(filePath: string) {
  const deadline = Date.now() + PROCESS_READINESS_TIMEOUT_MS
  while (Date.now() < deadline) {
    try {
      const parsed: unknown = JSON.parse(await fs.readFile(filePath, 'utf8'))
      assertProcessIdentity(parsed)
      return parsed
    } catch (error) {
      if (error instanceof SyntaxError || errorCode(error) === 'ENOENT') {
        await new Promise((resolve) => setTimeout(resolve, PROCESS_READINESS_POLL_INTERVAL_MS))
        continue
      }
      throw error
    }
  }
  throw new Error(`Timed out waiting for process readiness at ${filePath}.`)
}

/**
 * Arguments that start tests/fixtures/child-process/process-tree.ts: it starts a descendant, writes
 * their identity to `readinessPath`, then exits or stays alive.
 */
export function processTreeArguments(readinessPath: string, exitRootAfterReady: boolean) {
  return [
    childProcessFixture('process-tree.ts'),
    readinessPath,
    exitRootAfterReady ? 'exit' : 'stay',
  ]
}

export function forceStopProcessTree(identity: ProcessIdentity | undefined) {
  if (identity === undefined) return
  try {
    process.kill(-identity.processGroupId, 'SIGKILL')
  } catch (error) {
    if (errorCode(error) !== 'ESRCH') throw error
  }
  try {
    process.kill(identity.descendantPid, 'SIGKILL')
  } catch (error) {
    if (errorCode(error) !== 'ESRCH') throw error
  }
}

export function waitForExit(child: ChildProcess) {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve()
  return new Promise<void>((resolve, reject) => {
    const onExit = () => {
      clearTimeout(timer)
      child.off('error', onError)
      resolve()
    }
    const onError = (error: Error) => {
      clearTimeout(timer)
      child.off('exit', onExit)
      reject(error)
    }
    const timer = setTimeout(() => {
      child.off('exit', onExit)
      child.off('error', onError)
      reject(new Error('Timed out waiting for the process-tree fixture root to exit.'))
    }, PROCESS_READINESS_TIMEOUT_MS)
    child.once('exit', onExit)
    child.once('error', onError)
  })
}
