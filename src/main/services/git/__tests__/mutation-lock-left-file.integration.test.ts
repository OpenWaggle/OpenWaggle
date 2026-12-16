import { spawnSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import * as Effect from 'effect/Effect'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { systemFailure } from '../../../adapters/git/__tests__/file-system-doubles.test-support'
import {
  installFileSystemOverrides,
  restoreNodePlatformServices,
} from '../../../test-support/platform-file-system'
import { installGitDrainProbe } from '../git-mutation-bounds'
import { runWithGitMutationLock } from '../mutation-lock'
import { gitMutationLockFile } from '../mutation-lock-file'

const TEST_TIMEOUT_MS = 60_000
const WAIT_MS = 30_000
const TRIES_AT_A_RELEASE = 5
/** In place of twelve tries five seconds apart. */
const RETRIES = 4
const RETRY_MS = 40
/** Longer than every later try takes together. */
const PAST_EVERY_RETRY_MS = RETRY_MS * RETRIES * 3

vi.mock('../git-mutation-bounds', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../git-mutation-bounds')>()),
  GIT_LEFT_LOCK_RETRIES: 4,
  GIT_LEFT_LOCK_RETRY_MS: 40,
}))

/**
 * How often removing the lock file fails next, in place of the system, and how often it was
 * tried; and how often reading it throws next, as nothing in the system does.
 */
const system = vi.hoisted(() => ({ failures: 0, tried: 0, throws: 0 }))

beforeAll(() => {
  installFileSystemOverrides((real) => ({
    remove: (file, options) => {
      if (!file.endsWith('openwaggle-mutation.lock')) return real.remove(file, options)
      system.tried += 1
      if (system.failures > 0) {
        system.failures -= 1
        return Effect.fail(systemFailure({ code: 'EBUSY', method: 'remove', path: file }))
      }
      return real.remove(file, options)
    },
    readFileString: (file, encoding) => {
      if (!file.endsWith('openwaggle-mutation.lock') || system.throws === 0) {
        return real.readFileString(file, encoding)
      }
      system.throws -= 1
      throw new Error('thrown, as the test says')
    },
  }))
})
afterAll(restoreNodePlatformServices)

const logged = vi.hoisted(() => {
  const lines: { level: string; message: string }[] = []
  return { lines }
})

vi.mock('../../../logger', () => ({
  createLogger: () => ({
    debug: () => undefined,
    error: () => undefined,
    info: (message: string) => logged.lines.push({ level: 'info', message }),
    warn: (message: string) => logged.lines.push({ level: 'warn', message }),
  }),
}))

const LEFT = { level: 'warn', message: 'Left a Git mutation lock file that could not be removed' }
const GONE = { level: 'info', message: 'A Git mutation lock file that a release left is gone' }
const GAVE_UP = {
  level: 'warn',
  message: 'Gave up on a Git mutation lock file that cannot be removed',
}

/*
 * A lock file that a release could not remove stays, and names this process, which runs. Another
 * OpenWaggle process then waited its whole limit for it at every mutation and was refused, until
 * this process's next mutation in that repository took the file away, and that may never come.
 * The file is tried for again afterwards, for a while, without a mutation.
 */
describe('a Git mutation lock file that a release left', () => {
  let root = ''
  let repository = ''
  let lock = ''
  let isStopping = false

  beforeEach(async () => {
    root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-lock-left-')))
    repository = path.join(root, 'repository')
    spawnSync('git', ['init', '--quiet', '-b', 'main', repository])
    lock = gitMutationLockFile(path.join(repository, '.git'))
    logged.lines.length = 0
    Object.assign(system, { failures: 0, tried: 0, throws: 0 })
    isStopping = false
    installGitDrainProbe(() => isStopping)
  })

  afterEach(async () => {
    installGitDrainProbe(() => false)
    await fs.rm(root, { recursive: true, force: true })
  })

  const mutate = (operation: () => Promise<unknown> = async () => 'done') =>
    runWithGitMutationLock(repository, operation, { waitLimitMs: WAIT_MS })

  const isThere = () =>
    fs.access(lock).then(
      () => true,
      () => false,
    )

  it(
    'is removed a while later, without another mutation',
    async () => {
      system.failures = TRIES_AT_A_RELEASE + 1
      await mutate()
      await expect(isThere()).resolves.toBe(true)

      await vi.waitFor(async () => expect(await isThere()).toBe(false))

      expect(system.tried).toBe(TRIES_AT_A_RELEASE + 2)
      await vi.waitFor(() => expect(logged.lines).toEqual([LEFT, GONE]))
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'is tried for a few times and no more, with a warning at the end',
    async () => {
      system.failures = 1000
      await mutate()

      await vi.waitFor(() => expect(logged.lines).toEqual([LEFT, GAVE_UP]))
      await sleep(PAST_EVERY_RETRY_MS)

      expect(system.tried).toBe(TRIES_AT_A_RELEASE + RETRIES)
      await expect(isThere()).resolves.toBe(true)
    },
    TEST_TIMEOUT_MS,
  )

  // A Host that stops ends its process, and a file whose process has ended is taken over.
  it(
    'is not tried for once the Session Host stops',
    async () => {
      system.failures = TRIES_AT_A_RELEASE
      await mutate()
      isStopping = true

      await sleep(PAST_EVERY_RETRY_MS)

      expect(system.tried).toBe(TRIES_AT_A_RELEASE)
      await expect(isThere()).resolves.toBe(true)
      expect(logged.lines).toEqual([LEFT])
    },
    TEST_TIMEOUT_MS,
  )

  /*
   * This process's next mutation takes the left file over and makes its own, which says the same:
   * the same number and start. A later try must not take that one for the file that was left.
   */
  it(
    'leaves the lock file of a mutation of this process that runs meanwhile',
    async () => {
      system.failures = TRIES_AT_A_RELEASE
      await mutate()
      const left = await fs.readFile(lock, 'utf8')
      const during: { there: boolean; tried: number }[] = []

      await mutate(async () => {
        await sleep(PAST_EVERY_RETRY_MS)
        during.push({ there: (await fs.readFile(lock, 'utf8')) === left, tried: system.tried })
      })

      expect(during).toEqual([{ there: true, tried: TRIES_AT_A_RELEASE }])
      await expect(isThere()).resolves.toBe(false)
    },
    TEST_TIMEOUT_MS,
  )

  // The try waited for its turn behind a mutation, and the Host began to stop meanwhile.
  it(
    'is not tried for when the Session Host began to stop while the try waited for its turn',
    async () => {
      system.failures = TRIES_AT_A_RELEASE
      await mutate()

      await mutate(async () => {
        await sleep(RETRY_MS * 3)
        isStopping = true
        // This mutation's own release leaves the file again, with the same text.
        system.failures = TRIES_AT_A_RELEASE
      })
      await sleep(PAST_EVERY_RETRY_MS)

      expect(system.tried).toBe(TRIES_AT_A_RELEASE * 2)
      await expect(isThere()).resolves.toBe(true)
      expect(logged.lines).not.toContainEqual(GONE)
    },
    TEST_TIMEOUT_MS,
  )

  // A try that kept the turn would hold every later mutation of the repository in this process.
  it(
    'gives its turn back, and tries again, when the removal throws',
    async () => {
      system.failures = TRIES_AT_A_RELEASE
      await mutate()
      system.throws = 1
      await vi.waitFor(() => expect(system.throws).toBe(0))
      const stop = new AbortController()
      const tooLate = sleep(PAST_EVERY_RETRY_MS * 10, 'still waits', { signal: stop.signal })

      const next = await Promise.race([mutate(), tooLate.catch(() => 'still waits')])
      stop.abort()

      expect(next).toBe('done')
      await vi.waitFor(() => expect(logged.lines).toContainEqual(GONE))
      expect(logged.lines).not.toContainEqual(GAVE_UP)
    },
    TEST_TIMEOUT_MS,
  )
})
