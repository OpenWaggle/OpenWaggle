import { type ChildProcess, spawn } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getSafeChildEnv } from '../../env'
import { SESSION_HOST_SCRIPT } from '../../test-support/script-fixtures'
import { killRecordedSessionHost } from '../session-host-kill'
import {
  acquireSessionHostOwnership,
  isSessionHostOwnershipLockHeld,
} from '../session-host-ownership'
import {
  recordSessionHostProcess,
  sessionHostProcessRecordPath,
} from '../session-host-process-record'
import {
  readSessionHostProcessRecord,
  sessionHostKillDependencies,
} from '../session-host-restart-client'
import { processExists } from '../session-host-update-release'

/**
 * A restart kills a Host that did not exit only with proof (ADR 0110). These run the real proof
 * against a real child process holding the real ownership lock.
 */
describe('Session Host kill with proof', () => {
  let temporaryRoot = ''
  const children: ChildProcess[] = []

  async function startOwner(targetPath: string) {
    const child = spawn(process.execPath, [SESSION_HOST_SCRIPT.blockedOwner, targetPath], {
      env: getSafeChildEnv(),
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    children.push(child)
    await new Promise<void>((resolve, reject) => {
      child.once('error', reject)
      child.once('exit', (code) => reject(new Error(`Owner exited before acquisition: ${code}`)))
      child.stdout?.once('data', () => resolve())
    })
    const pid = child.pid
    if (pid === undefined) throw new Error('The owner has no process id.')
    return { child, pid }
  }

  async function writeRecord(targetPath: string, processId: number, startOffsetMs = 0) {
    const startedAt = await sessionHostKillDependencies(targetPath).readProcessStartTime(processId)
    if (startedAt === null) throw new Error('The owner start time cannot be read.')
    await fs.writeFile(
      sessionHostProcessRecordPath(targetPath),
      JSON.stringify({
        processId,
        processStartedAt: startedAt + startOffsetMs,
        hostInstanceId: 'host-old',
      }),
    )
  }

  function dependencies(targetPath: string) {
    return {
      ...sessionHostKillDependencies(targetPath),
      processExists,
      now: Date.now,
      wait: (milliseconds: number) =>
        new Promise<void>((resolve) => setTimeout(resolve, milliseconds)),
    }
  }

  beforeEach(async () => {
    temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-host-kill-'))
  })

  afterEach(async () => {
    for (const child of children.splice(0)) {
      if (child.exitCode !== null || child.signalCode !== null) continue
      const exited = once(child, 'exit')
      child.kill('SIGKILL')
      await exited
    }
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  it('reads a held lock without taking or keeping it', async () => {
    const targetPath = path.join(temporaryRoot, 'session-host.sqlite')
    expect(isSessionHostOwnershipLockHeld(targetPath)).toBe(false)

    const { child } = await startOwner(targetPath)
    expect(isSessionHostOwnershipLockHeld(targetPath)).toBe(true)
    await expect(acquireSessionHostOwnership(targetPath, { timeoutMs: 0 })).rejects.toMatchObject({
      code: 'ELOCKED',
    })

    const exited = once(child, 'exit')
    child.kill('SIGKILL')
    await exited
    expect(isSessionHostOwnershipLockHeld(targetPath)).toBe(false)
    // Reading it left nothing behind: the next Host takes the lock at once.
    const next = await acquireSessionHostOwnership(targetPath, { timeoutMs: 0 })
    await next.release()
  })

  it('records this process and removes only its own record', async () => {
    const targetPath = path.join(temporaryRoot, 'session-host.sqlite')
    const record = recordSessionHostProcess({ databasePath: targetPath, hostInstanceId: 'host-a' })
    await expect(record.written).resolves.toBe(true)
    const written = await readSessionHostProcessRecord(targetPath)
    expect(written).toMatchObject({ processId: process.pid, hostInstanceId: 'host-a' })
    const startedAt = await sessionHostKillDependencies(targetPath).readProcessStartTime(
      process.pid,
    )
    expect(Math.abs((startedAt ?? 0) - (written?.processStartedAt ?? 0))).toBeLessThan(2_000)
    expect((await fs.stat(sessionHostProcessRecordPath(targetPath))).mode & 0o777).toBe(0o600)

    // A successor's record stays when this Host exits after it.
    const successor = recordSessionHostProcess({
      databasePath: targetPath,
      hostInstanceId: 'host-b',
    })
    await successor.written
    await record.remove()
    expect(await readSessionHostProcessRecord(targetPath)).toMatchObject({
      hostInstanceId: 'host-b',
    })
    await successor.remove()
    expect(await readSessionHostProcessRecord(targetPath)).toBeNull()
  })

  it('kills the recorded owner and frees the lock', async () => {
    const targetPath = path.join(temporaryRoot, 'session-host.sqlite')
    const { child, pid } = await startOwner(targetPath)
    await writeRecord(targetPath, pid)
    const exited = once(child, 'exit')

    await expect(
      killRecordedSessionHost(
        { hostInstanceId: 'host-old', processId: pid },
        dependencies(targetPath),
      ),
    ).resolves.toEqual({ state: 'exited', killed: true })
    const [, signal] = await exited
    expect(signal).toBe('SIGKILL')
    expect(isSessionHostOwnershipLockHeld(targetPath)).toBe(false)
  })

  it('refuses a process whose start time is not the recorded one', async () => {
    const targetPath = path.join(temporaryRoot, 'session-host.sqlite')
    const { child, pid } = await startOwner(targetPath)
    await writeRecord(targetPath, pid, -60_000)

    await expect(
      killRecordedSessionHost({ hostInstanceId: 'host-old' }, dependencies(targetPath)),
    ).resolves.toEqual({ state: 'refused', reason: 'process-id-reused' })
    expect(child.exitCode).toBeNull()
    expect(processExists(pid)).toBe(true)
  })

  it('leaves a recorded process that does not hold the lock', async () => {
    const lockedPath = path.join(temporaryRoot, 'locked.sqlite')
    const otherPath = path.join(temporaryRoot, 'other.sqlite')
    const { pid } = await startOwner(lockedPath)
    // The record names a live process with the right start time, but this profile has no owner.
    await writeRecord(otherPath, pid)

    await expect(
      killRecordedSessionHost({ hostInstanceId: 'host-old' }, dependencies(otherPath)),
    ).resolves.toEqual({ state: 'exited', killed: false })
    expect(processExists(pid)).toBe(true)
  })
})
