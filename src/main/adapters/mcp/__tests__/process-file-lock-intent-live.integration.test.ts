import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { runPlatformEffect } from '../../../platform/platform-services'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { ProcessFileLockTimeoutError, withProcessFileLock } from '../process-file-lock'
import { recordLockHolder, takeOverAbandonedLock } from '../process-file-lock-holder'
import {
  deadProcessId,
  intentOf,
  liveProcessId,
  pidNamespace,
} from './process-file-lock.test-support'

vi.mock('../../../logger', () => ({
  createLogger: () => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() }),
}))

/** Far below the 120 s age rule, so only a takeover can finish in time. */
const WAIT_MS = 3000
const HOUR_MS = 3_600_000
/** How often a test looks at an intent while a call tries the lock. */
const POLL_MS = 20

function lockAndRun(target: string) {
  return withProcessFileLock(target, async () => 'ran', {
    waitUntilAvailable: true,
    maxWaitMs: WAIT_MS,
  })
}

async function lockTarget() {
  return path.join(await temporaryTestDirectory('ow-file-lock-'), 'migration.json')
}

/** The lock folder, made now, and when the file system says it was born. */
async function lockFolder(target: string) {
  await fs.mkdir(`${target}.lock`)
  return (await fs.stat(`${target}.lock`)).birthtimeMs
}

/** A record of a live holder about the folder there, so a contender only waits. */
async function liveHolderRecord(target: string) {
  const info = await fs.stat(`${target}.lock`)
  const identity = `${String(info.dev)}:${String(info.ino)}:${String(Math.trunc(info.birthtimeMs))}`
  const place = [os.hostname(), await pidNamespace()].map((field) => encodeURIComponent(field))
  const fields = [String(await liveProcessId()), identity, ...place, 'live-token']
  await fs.writeFile(`${target}.lock.holder`, `${fields.join(' ')}\n`)
}

/**
 * Whether `name` is an intent beside a lock, not one still being written: an intent is written to
 * a `.tmp` file, then renamed.
 */
function isIntent(name: string) {
  return name.includes('.lock.intent-') && !name.endsWith('.tmp')
}

/**
 * The times a contender's own intent had while `trying` ran: it is the only intent beside a lock
 * whose holder writes none.
 */
async function intentTimesWhile(target: string, trying: Promise<unknown>) {
  const times = new Set<number>()
  let settled = false
  const settle = () => {
    settled = true
  }
  // The caller awaits `trying` for its outcome; this only notes when it settled.
  void trying.then(settle, settle)
  while (!settled) {
    const names = await fs.readdir(path.dirname(target))
    const intent = names.find(isIntent)
    if (intent !== undefined) {
      const info = await fs.stat(path.join(path.dirname(target), intent)).catch(() => undefined)
      if (info) times.add(info.mtimeMs)
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_MS))
  }
  return times
}

/**
 * What `read` gives once it gives something, polled with no deadline but the test's: a test that
 * ended, timed out or failed, stops the poll, which then rejects.
 */
async function polledFor<T>(read: () => Promise<T | undefined>) {
  let testEnded = false
  onTestFinished(() => {
    testEnded = true
  })
  let value = await read()
  while (value === undefined) {
    if (testEnded) throw new Error('The test ended before the poll saw a value')
    await new Promise((resolve) => setTimeout(resolve, POLL_MS))
    value = await read()
  }
  return value
}

/** The text of an intent file and when it was dated, or undefined while there is none. */
async function seenIntent(file: string) {
  const [text, info] = await Promise.all([
    fs.readFile(file, 'utf8').catch(() => undefined),
    fs.stat(file).catch(() => undefined),
  ])
  return text === undefined || info === undefined ? undefined : { text, modifiedAt: info.mtimeMs }
}

// POSIX: the processes are shell children. Windows judges them the same way.
describe.skipIf(process.platform === 'win32')('a lock whose holder is alive', () => {
  it('stays held when its holder dated its intent just after the folder was born', async () => {
    // A file system can date a folder's birth from a coarser clock than the intent's time.
    const target = await lockTarget()
    const dead = await intentOf(target, await deadProcessId(), 'died-trying')
    const holder = await intentOf(target, await liveProcessId(), 'live-holder')
    const born = await lockFolder(target)
    await fs.utimes(dead, new Date(born - 1000), new Date(born - 1000))
    await fs.utimes(holder, new Date(born + 5), new Date(born + 5))

    await expect(lockAndRun(target)).rejects.toBeInstanceOf(ProcessFileLockTimeoutError)
    expect(await fs.readdir(path.dirname(target))).toContain('migration.json.lock')
  })

  it('stays held when its holder cannot tell its place, so its record names none', async () => {
    const target = await lockTarget()
    await intentOf(target, await deadProcessId(), 'died-trying')
    await lockFolder(target)
    const nowhere = Effect.succeed(null)
    await runPlatformEffect(
      recordLockHolder(target, { pid: await liveProcessId(), place: nowhere }),
    )
    const place = Effect.succeed({ host: os.hostname(), pidNamespace: await pidNamespace() })
    const judge = {
      pid: process.pid,
      place,
      isProcessAlive: () => false,
      processStartedAt: () => Effect.succeed(null),
    }

    await expect(
      runPlatformEffect(takeOverAbandonedLock(target, judge, new Set(), Date.now)),
    ).resolves.toBe(false)
    expect(await fs.readdir(path.dirname(target))).toContain('migration.json.lock')
  })
})

// POSIX, as above: the holders and the killed contender are shell children.
describe.skipIf(process.platform === 'win32')("a contender's intent", () => {
  it('is kept while its process holds the lock, and removed once it releases it', async () => {
    const target = await lockTarget()

    const listed = await withProcessFileLock(target, () => fs.readdir(path.dirname(target)))

    expect(listed.filter((name) => name.includes('.lock.intent-'))).toHaveLength(1)
    expect(await fs.readdir(path.dirname(target))).toEqual([])
  })

  it('is dated again at each try while the call waits', async () => {
    const target = await lockTarget()
    await lockFolder(target)
    await liveHolderRecord(target)
    const trying = lockAndRun(target)

    const times = await intentTimesWhile(target, trying)

    await expect(trying).rejects.toBeInstanceOf(ProcessFileLockTimeoutError)
    expect(times.size).toBeGreaterThan(1)
  })

  it('is written again, the same, at the next try once another process removed it', async () => {
    // A process that takes the lock sweeps an intent it cannot judge once it is old: one from a
    // host whose clock runs far behind, or from a waiter suspended between two tries.
    // The call waits with no deadline, so a busy machine cannot end its tries before the test has
    // seen one; the test ends the wait by removing the live holder's lock.
    const target = await lockTarget()
    await lockFolder(target)
    await liveHolderRecord(target)
    const trying = withProcessFileLock(target, async () => 'ran', { waitUntilAvailable: true })
    // Run before the folder's removal (last registered, first run): a test that fails before it
    // removes the holder's lock still ends the call, which would otherwise wait on forever.
    onTestFinished(async () => {
      await fs.rm(`${target}.lock.holder`, { force: true })
      await fs.rm(`${target}.lock`, { recursive: true, force: true })
      await trying.catch(() => undefined)
    })
    const intent = await polledFor(async () => {
      const names = await fs.readdir(path.dirname(target))
      const name = names.find(isIntent)
      return name === undefined ? undefined : path.join(path.dirname(target), name)
    })
    const written = await seenIntent(intent)
    await fs.rm(intent)

    // As it first appears again, before a later try dates it once more.
    const writtenAgain = await polledFor(() => seenIntent(intent))
    await fs.rm(`${target}.lock.holder`)
    await fs.rm(`${target}.lock`, { recursive: true })

    await expect(trying).resolves.toBe('ran')
    expect(written?.text).toMatch(/^\d+ \S+ \S+ \S+\n$/)
    expect(writtenAgain?.text).toBe(written?.text)
    // Dated now: an intent dated before the sweep would leave a folder's window at once.
    expect(writtenAgain?.modifiedAt).toBeGreaterThan(written?.modifiedAt ?? Infinity)
  })

  it('is dated again at each try of a call that does not wait', async () => {
    const target = await lockTarget()
    await lockFolder(target)
    await liveHolderRecord(target)
    const trying = withProcessFileLock(target, async () => 'ran')

    const times = await intentTimesWhile(target, trying)

    await expect(trying).rejects.toMatchObject({ code: 'ELOCKED' })
    expect(times.size).toBeGreaterThan(1)
  })

  it('a killed contender left is removed by the next lock, with no one else waiting', async () => {
    const target = await lockTarget()
    const left = await intentOf(target, await deadProcessId(), 'killed-waiting')
    await fs.utimes(left, new Date(Date.now() - HOUR_MS), new Date(Date.now() - HOUR_MS))

    await expect(lockAndRun(target)).resolves.toBe('ran')

    expect(await fs.readdir(path.dirname(target))).toEqual([])
  })

  it('a live contender wrote is kept by the next lock, however old it is', async () => {
    // A contender still waiting dates its intent again at its next try.
    const target = await lockTarget()
    const waiting = await intentOf(target, await liveProcessId(), 'still-waiting')
    await fs.utimes(waiting, new Date(Date.now() - HOUR_MS), new Date(Date.now() - HOUR_MS))

    await expect(lockAndRun(target)).resolves.toBe('ran')

    expect(await fs.readdir(path.dirname(target))).toEqual([path.basename(waiting)])
  })
})
