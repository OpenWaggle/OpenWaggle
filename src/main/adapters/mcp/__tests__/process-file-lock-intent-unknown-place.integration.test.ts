import fs from 'node:fs/promises'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { describe, expect, it, vi } from 'vitest'
import { runPlatformEffect } from '../../../platform/platform-services'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { ProcessFileLockTimeoutError, withProcessFileLock } from '../process-file-lock'
import {
  removeLockIntent,
  UNJUDGED_INTENT_STALE_MS,
  writeLockIntent,
} from '../process-file-lock-intent'
import { deadProcessId } from './process-file-lock.test-support'

vi.mock('../../../logger', () => ({
  createLogger: () => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() }),
}))

/** Far below the 120 s age rule, so only a takeover can finish in time. */
const WAIT_MS = 3000

function lockAndRun(target: string) {
  return withProcessFileLock(target, async () => 'ran', {
    waitUntilAvailable: true,
    maxWaitMs: WAIT_MS,
  })
}

async function lockTarget() {
  return path.join(await temporaryTestDirectory('ow-file-lock-'), 'migration.json')
}

/** The intent a process that could not tell its host or pid namespace wrote. */
async function intentWithNoPlace(target: string, pid: number, token: string) {
  const file = `${target}.lock.intent-${token}`
  await fs.writeFile(file, `${String(pid)} ? ? ${token}\n`)
  return file
}

/** The intent a process on another host wrote, to a folder both hosts share. */
async function intentFromAnotherHost(target: string, pid: number, token: string) {
  const file = `${target}.lock.intent-${token}`
  await fs.writeFile(file, `${String(pid)} another-host 4026531836 ${token}\n`)
  return file
}

/** Dates `files` `ago` milliseconds back. */
async function datedAgo(ago: number, ...files: readonly string[]) {
  const then = new Date(Date.now() - ago)
  await Promise.all(files.map((file) => fs.utimes(file, then, then)))
}

describe('a process that cannot tell its place', () => {
  it("still writes its intent, with '?' for its host and pid namespace", async () => {
    const target = await lockTarget()
    const nowhere = { pid: process.pid, place: Effect.succeed(null) }

    const token = await runPlatformEffect(writeLockIntent(target, nowhere))

    expect(token).not.toBeNull()
    const text = await fs.readFile(`${target}.lock.intent-${String(token)}`, 'utf8')
    expect(text).toBe(`${String(process.pid)} ? ? ${String(token)}\n`)
    await runPlatformEffect(removeLockIntent(target, token))
  })
})

// POSIX: the dead process is a shell child's. Windows judges it the same way.
describe.skipIf(process.platform === 'win32')("an intent with '?' for its place", () => {
  it('keeps a lock with no record held, though the process it names is gone', async () => {
    // It cannot be told from the intent of a live holder elsewhere that wrote no record.
    const target = await lockTarget()
    await intentWithNoPlace(target, await deadProcessId(), 'died-trying')
    await fs.mkdir(`${target}.lock`)

    await expect(lockAndRun(target)).rejects.toBeInstanceOf(ProcessFileLockTimeoutError)
    expect(await fs.readdir(path.dirname(target))).toContain('migration.json.lock')
  })
})

// POSIX, as above: the killed process is a shell child's.
describe.skipIf(process.platform === 'win32')(
  'an intent no one can judge, left by a killed process',
  () => {
    it('is removed by the next lock once it is old, and kept until then', async () => {
      // '?' for its place, or another host's: this host cannot tell whether its process is gone.
      const target = await lockTarget()
      const pid = await deadProcessId()
      const old = [
        await intentWithNoPlace(target, pid, 'no-place-long-ago'),
        await intentFromAnotherHost(target, pid, 'other-host-long-ago'),
      ]
      const recent = [
        await intentWithNoPlace(target, pid, 'no-place-recently'),
        await intentFromAnotherHost(target, pid, 'other-host-recently'),
      ]
      await datedAgo(UNJUDGED_INTENT_STALE_MS + 60_000, ...old)
      await datedAgo(UNJUDGED_INTENT_STALE_MS / 2, ...recent)

      await expect(lockAndRun(target)).resolves.toBe('ran')

      // In name order: Linux (ext4) lists a folder in hash order.
      expect((await fs.readdir(path.dirname(target))).toSorted()).toEqual(
        recent.map((file) => path.basename(file)).toSorted(),
      )
    })
  },
)
