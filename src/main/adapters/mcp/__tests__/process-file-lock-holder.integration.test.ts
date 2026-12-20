import { spawn } from 'node:child_process'
import { mkdirSync, rmSync } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Option from 'effect/Option'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { runPlatformEffect } from '../../../platform/platform-services'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { ProcessFileLockTimeoutError, withProcessFileLock } from '../process-file-lock'
import { recordLockHolder, takeOverAbandonedLock } from '../process-file-lock-holder'

/** Far below the 120 s age rule, so only a takeover by holder can finish in time. */
const WAIT_MS = 3000
const HOUR_MS = 3_600_000
/** proper-lockfile's refresh interval in `process-file-lock.ts`, and a little over. */
const LOCK_REFRESH_MS = 31_000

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

/** This process's pid namespace as the holder records it: the Linux link, `-` elsewhere. */
async function pidNamespace() {
  return process.platform === 'linux' ? fs.readlink('/proc/self/ns/pid') : '-'
}

interface LeftLockOptions {
  /** The record is about another folder than the one there. */
  readonly otherFolder?: boolean
  /** Where the record says its holder was; `none` for a record that names no place. */
  readonly place?: { readonly host: string; readonly pidNamespace: string } | 'none'
}

/**
 * The lock a holder killed while it held it leaves: proper-lockfile's fresh lock folder, and the
 * holder's record of it beside it, by default from this host and pid namespace.
 */
async function leftLock(target: string, pid: number, options: LeftLockOptions = {}) {
  const folder = `${target}.lock`
  await fs.mkdir(folder)
  // Read as the holder reads it, through the platform FileSystem.
  const info = await runPlatformEffect(FileSystem.FileSystem.use((files) => files.stat(folder)))
  const inode =
    BigInt(Option.getOrElse(info.ino, () => 0)) + BigInt(options.otherFolder === true ? 1 : 0)
  const born = Option.getOrUndefined(info.birthtime)?.getTime() ?? 0
  const place = options.place ?? { host: os.hostname(), pidNamespace: await pidNamespace() }
  const fields = [String(pid), `${String(inode)}:${String(born)}`]
  if (place !== 'none') {
    fields.push(encodeURIComponent(place.host), encodeURIComponent(place.pidNamespace))
  }
  await fs.writeFile(`${folder}.holder`, `${fields.join(' ')}\n`)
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

  // ~/.openwaggle can sit on a shared or NFS home, and a container sees other process ids.
  it('stays held when its record is from another host', async () => {
    const target = path.join(await temporaryTestDirectory('ow-file-lock-'), 'migration.json')
    const place = { host: `not-${os.hostname()}`, pidNamespace: await pidNamespace() }
    await leftLock(target, await deadProcessId(), { place })

    await expect(lockAndRun(target)).rejects.toBeInstanceOf(ProcessFileLockTimeoutError)
  })

  it('stays held when its record is from another pid namespace', async () => {
    const target = path.join(await temporaryTestDirectory('ow-file-lock-'), 'migration.json')
    const place = { host: os.hostname(), pidNamespace: 'pid:[1]' }
    await leftLock(target, await deadProcessId(), { place })

    await expect(lockAndRun(target)).rejects.toBeInstanceOf(ProcessFileLockTimeoutError)
  })

  it('stays held when its record names no host or pid namespace', async () => {
    const target = path.join(await temporaryTestDirectory('ow-file-lock-'), 'migration.json')
    await leftLock(target, await deadProcessId(), { place: 'none' })

    await expect(lockAndRun(target)).rejects.toBeInstanceOf(ProcessFileLockTimeoutError)
  })
})

describe('a process file lock lost while its operation runs', () => {
  it('ends the operation normally and leaves the lock folder to whoever has it', async () => {
    // proper-lockfile refreshes the lock every 30 s; fake setTimeout reaches that refresh now.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true })
    onTestFinished(() => {
      vi.useRealTimers()
    })
    const target = path.join(await temporaryTestDirectory('ow-file-lock-'), 'migration.json')

    const result = await withProcessFileLock(target, async () => {
      // Another process judged the lock stale and took it: the folder is now its.
      await fs.rm(`${target}.lock`, { recursive: true })
      await fs.mkdir(`${target}.lock`)
      await vi.advanceTimersByTimeAsync(LOCK_REFRESH_MS)
      // The refresh's stat answers on a real I/O turn.
      await new Promise((resolve) => setImmediate(resolve))
      await vi.advanceTimersByTimeAsync(1)
      return 'ran'
    })

    expect(result).toBe('ran')
    expect(await fs.readdir(path.dirname(target))).toContain('migration.json.lock')
  })
})

describe.skipIf(process.platform === 'win32')('taking over an abandoned lock', () => {
  it('leaves a lock folder replaced after the holder was judged gone', async () => {
    const target = path.join(await temporaryTestDirectory('ow-file-lock-'), 'migration.json')
    const folder = `${target}.lock`
    await fs.mkdir(folder)
    const place = Effect.succeed({ host: os.hostname(), pidNamespace: await pidNamespace() })
    await runPlatformEffect(recordLockHolder(target, { pid: await deadProcessId(), place }))
    let judged = 0
    const judge = {
      pid: process.pid,
      place,
      processStartedAt: () => Effect.succeed(null),
      // The second judgement is the one under the takeover lock. Right after it the folder is
      // removed by the age rule and made again by a new holder.
      isProcessAlive: () => {
        judged += 1
        if (judged === 2) {
          rmSync(folder, { recursive: true })
          mkdirSync(folder)
        }
        return false
      },
    }

    await expect(
      runPlatformEffect(takeOverAbandonedLock(target, judge, new Set(), Date.now)),
    ).resolves.toBe(false)

    expect(judged).toBe(2)
    expect(await fs.readdir(path.dirname(target))).toContain('migration.json.lock')
  })
})
