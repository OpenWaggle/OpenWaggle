import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import * as FileSystem from 'effect/FileSystem'
import * as Option from 'effect/Option'
import { describe, expect, it, onTestFinished } from 'vitest'
import { runPlatformEffect } from '../../../platform/platform-services'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { ProcessFileLockTimeoutError, withProcessFileLock } from '../process-file-lock'

/** Far below the 120 s age rule, so only a takeover by holder can finish in time. */
const WAIT_MS = 3000
const HOUR_MS = 3_600_000

/** A process that has exited: its id names no process now. */
async function deadProcessId() {
  const child = spawn('/bin/sh', ['-c', 'exit 0'], { stdio: 'ignore' })
  await new Promise((resolve) => child.once('exit', resolve))
  if (child.pid === undefined) throw new Error('the child has no pid')
  return child.pid
}

/** A process alive until the test ends. */
async function liveProcessId() {
  const child = spawn('/bin/sh', ['-c', 'sleep 30'], { stdio: 'ignore' })
  await new Promise((resolve) => child.once('spawn', resolve))
  onTestFinished(() => {
    child.kill('SIGKILL')
  })
  if (child.pid === undefined) throw new Error('the child has no pid')
  return child.pid
}

/**
 * The lock a holder killed while it held it leaves: proper-lockfile's fresh lock folder, and the
 * holder's record of it beside it, optionally for another folder.
 */
async function leftLock(target: string, pid: number, options: { otherFolder?: boolean } = {}) {
  const folder = `${target}.lock`
  await fs.mkdir(folder)
  // Read as the holder reads it, through the platform FileSystem.
  const info = await runPlatformEffect(FileSystem.FileSystem.use((files) => files.stat(folder)))
  const inode =
    BigInt(Option.getOrElse(info.ino, () => 0)) + BigInt(options.otherFolder === true ? 1 : 0)
  const born = Option.getOrUndefined(info.birthtime)?.getTime() ?? 0
  await fs.writeFile(`${folder}.holder`, `${String(pid)} ${String(inode)}:${String(born)}\n`)
  return `${folder}.holder`
}

function lockAndRun(target: string) {
  return withProcessFileLock(target, async () => 'ran', {
    waitUntilAvailable: true,
    maxWaitMs: WAIT_MS,
  })
}

// POSIX: the holder processes are shell children. Windows judges holders the same way, by
// process.kill and the PowerShell start time.
describe.skipIf(process.platform === 'win32')('a process file lock left by its holder', () => {
  it('is taken over at once when its recorded holder has exited', async () => {
    const target = path.join(await temporaryTestDirectory('ow-file-lock-'), 'migration.json')
    await leftLock(target, await deadProcessId())
    const started = Date.now()

    await expect(lockAndRun(target)).resolves.toBe('ran')

    expect(Date.now() - started).toBeLessThan(WAIT_MS)
    // Released normally: no folder and no record are left.
    expect(await fs.readdir(path.dirname(target))).toEqual([])
  })

  it('is taken over when its holder id now names a process that started after the record', async () => {
    const target = path.join(await temporaryTestDirectory('ow-file-lock-'), 'migration.json')
    const record = await leftLock(target, await liveProcessId())
    const anHourAgo = new Date(Date.now() - HOUR_MS)
    await fs.utimes(record, anHourAgo, anHourAgo)

    await expect(lockAndRun(target)).resolves.toBe('ran')
  })

  it('stays held while its recorded holder is alive', async () => {
    const target = path.join(await temporaryTestDirectory('ow-file-lock-'), 'migration.json')
    await leftLock(target, await liveProcessId())

    await expect(lockAndRun(target)).rejects.toBeInstanceOf(ProcessFileLockTimeoutError)
    expect(await fs.readdir(path.dirname(target))).toEqual([
      'migration.json.lock',
      'migration.json.lock.holder',
    ])
  })

  it('stays held when the record is about another lock folder', async () => {
    const target = path.join(await temporaryTestDirectory('ow-file-lock-'), 'migration.json')
    await leftLock(target, await deadProcessId(), { otherFolder: true })

    await expect(lockAndRun(target)).rejects.toBeInstanceOf(ProcessFileLockTimeoutError)
  })
})
