import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { runPlatformEffect } from '../../../platform/platform-services'
import {
  fileSystemFailure,
  installFileSystemOverrides,
} from '../../../test-support/platform-file-system'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { ProcessFileLockTimeoutError, withProcessFileLock } from '../process-file-lock'
import { recordLockHolder } from '../process-file-lock-holder'
import {
  deadProcessId,
  intentOf,
  liveProcessId,
  pidNamespace,
} from './process-file-lock.test-support'

vi.mock('../../../logger', () => ({
  createLogger: () => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() }),
}))

/** Far below the 120 s age rule, so only a takeover by intent can finish in time. */
const WAIT_MS = 3000
const HOUR_MS = 3_600_000

/**
 * What a holder killed between making proper-lockfile's folder and writing its record leaves:
 * its intent, then the folder, and an empty record as a build before this one could leave.
 */
async function lockLeftBeforeItsRecord(target: string, pid: number) {
  const intent = await intentOf(target, pid, 'killed-holder')
  await fs.mkdir(`${target}.lock`)
  await fs.writeFile(`${target}.lock.holder`, '')
  return intent
}

function lockAndRun(target: string) {
  return withProcessFileLock(target, async () => 'ran', {
    waitUntilAvailable: true,
    maxWaitMs: WAIT_MS,
  })
}

// POSIX: the processes are shell children. Windows judges them the same way.
describe.skipIf(process.platform === 'win32')('a process file lock with no record about it', () => {
  it('is taken over at once when its holder died before writing its record', async () => {
    const target = path.join(await temporaryTestDirectory('ow-file-lock-'), 'migration.json')
    await lockLeftBeforeItsRecord(target, await deadProcessId())
    const started = Date.now()

    await expect(lockAndRun(target)).resolves.toBe('ran')

    expect(Date.now() - started).toBeLessThan(WAIT_MS)
    // Released normally: no folder, record or intent is left.
    expect(await fs.readdir(path.dirname(target))).toEqual([])
  })

  it('stays held while a contender that tried before the folder was made is alive', async () => {
    const target = path.join(await temporaryTestDirectory('ow-file-lock-'), 'migration.json')
    // Another contender died trying in the same seconds: the live one may still be the holder.
    await intentOf(target, await deadProcessId(), 'died-trying')
    await lockLeftBeforeItsRecord(target, await liveProcessId())

    await expect(lockAndRun(target)).rejects.toBeInstanceOf(ProcessFileLockTimeoutError)
    // In name order: Linux (ext4) lists a folder in hash order.
    expect((await fs.readdir(path.dirname(target))).toSorted()).toEqual([
      'migration.json.lock',
      'migration.json.lock.holder',
      'migration.json.lock.intent-died-trying',
      'migration.json.lock.intent-killed-holder',
    ])
  })

  it('stays held while its recorded holder is alive, though the record names another folder', async () => {
    // Two processes can read one folder's birth time differently (a runtime that rounds it, or a
    // file system that reports none to one of them), so a live holder's record may not name the
    // folder there. A contender that died trying just before the folder was made left an intent.
    const target = path.join(await temporaryTestDirectory('ow-file-lock-'), 'migration.json')
    await intentOf(target, await deadProcessId(), 'died-trying')
    await fs.mkdir(`${target}.lock`)
    const place = [os.hostname(), await pidNamespace()].map((field) => encodeURIComponent(field))
    const otherFolder = `1:1:${String(Date.now() - HOUR_MS)}`
    const record = [String(await liveProcessId()), otherFolder, ...place, 'live-token'].join(' ')
    await fs.writeFile(`${target}.lock.holder`, `${record}\n`)

    await expect(lockAndRun(target)).rejects.toBeInstanceOf(ProcessFileLockTimeoutError)
    expect(await fs.readdir(path.dirname(target))).toContain('migration.json.lock')
  })

  it('stays held when the only intent dates from well before the folder, and drops it', async () => {
    const target = path.join(await temporaryTestDirectory('ow-file-lock-'), 'migration.json')
    const intent = await intentOf(target, await deadProcessId(), 'long-gone')
    const anHourAgo = new Date(Date.now() - HOUR_MS)
    await fs.utimes(intent, anHourAgo, anHourAgo)
    // A build before this one made the folder, without an intent or a record.
    await fs.mkdir(`${target}.lock`)

    await expect(lockAndRun(target)).rejects.toBeInstanceOf(ProcessFileLockTimeoutError)
    expect(await fs.readdir(path.dirname(target))).toEqual(['migration.json.lock'])
  })
})

describe('a holder killed while writing its record', () => {
  it('leaves no empty record', async () => {
    // The kill lands once the file is made, before a byte of it is written.
    const { restore } = installFileSystemOverrides((node) => ({
      writeFileString: (file) =>
        Effect.andThen(
          node.writeFileString(file, ''),
          Effect.fail(fileSystemFailure('Unknown', 'writeFileString', { path: file })),
        ),
      open: (file, options) =>
        Effect.andThen(
          node.open(file, options),
          Effect.fail(fileSystemFailure('Unknown', 'open', { path: file })),
        ),
    }))
    onTestFinished(restore)
    const target = path.join(await temporaryTestDirectory('ow-file-lock-'), 'migration.json')
    await fs.mkdir(`${target}.lock`)
    const place = Effect.succeed({ host: os.hostname(), pidNamespace: await pidNamespace() })

    await runPlatformEffect(recordLockHolder(target, { pid: process.pid, place }))

    expect(await fs.readdir(path.dirname(target))).toEqual(['migration.json.lock'])
  })
})
