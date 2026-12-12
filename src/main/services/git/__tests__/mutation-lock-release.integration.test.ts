import { spawnSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runWithGitMutationLock, withGitMutationLock } from '../mutation-lock'
import { gitMutationLockFile } from '../mutation-lock-file'

const TEST_TIMEOUT_MS = 60_000
const WAIT_MS = 30_000
const TRIES_AT_A_RELEASE = 5

type FileSystem = typeof import('node:fs/promises')

/**
 * How often removing the lock file fails next, in place of the system, and how often it was
 * tried; and how often reading the file fails next.
 */
const system = vi.hoisted(() => ({ failures: 0, tried: 0, unreadable: 0 }))

vi.mock('node:fs/promises', async (importOriginal) => {
  const real = await importOriginal<FileSystem & { readonly default: FileSystem }>()
  const rm: typeof real.rm = async (file, options) => {
    if (!String(file).endsWith('openwaggle-mutation.lock')) return real.rm(file, options)
    system.tried += 1
    if (system.failures > 0) {
      system.failures -= 1
      throw Object.assign(new Error('EBUSY: as the test says'), { code: 'EBUSY' })
    }
    return real.rm(file, options)
  }
  const readFile = new Proxy(real.readFile, {
    apply: (read, self, args: unknown[]) => {
      const isLock = String(args[0]).endsWith('openwaggle-mutation.lock')
      if (!isLock || system.unreadable === 0) return Reflect.apply(read, self, args)
      system.unreadable -= 1
      return Promise.reject(Object.assign(new Error('EBUSY: as the test says'), { code: 'EBUSY' }))
    },
  })
  return { ...real, rm, readFile, default: { ...real.default, rm, readFile } }
})

const warned = vi.hoisted(() => {
  const lines: { message: string; data: unknown }[] = []
  return { lines }
})

vi.mock('../../../logger', () => ({
  createLogger: () => ({
    debug: () => undefined,
    info: () => undefined,
    error: () => undefined,
    warn: (message: string, data: unknown) => warned.lines.push({ message, data }),
  }),
}))

/*
 * Giving the lock back removes its file, after the mutation is done. A file that could not be
 * removed (one a scanner has open on Windows) made the release throw, and the mutation that had
 * just finished was answered as failed: a handoff that had applied was then rolled back.
 */
describe('giving the Git mutation lock back when its file cannot be removed', () => {
  let root = ''
  let repository = ''
  let lock = ''

  beforeEach(async () => {
    root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-lock-release-')))
    repository = path.join(root, 'repository')
    spawnSync('git', ['init', '--quiet', '-b', 'main', repository])
    lock = gitMutationLockFile(path.join(repository, '.git'))
    warned.lines.length = 0
    Object.assign(system, { failures: 0, tried: 0, unreadable: 0 })
  })

  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true })
  })

  const mutate = () =>
    runWithGitMutationLock(repository, async () => 'done', { waitLimitMs: WAIT_MS })

  it(
    'tries again, and says nothing once the file is gone',
    async () => {
      system.failures = 2

      await expect(mutate()).resolves.toBe('done')

      expect(system.tried).toBe(3)
      await expect(fs.access(lock)).rejects.toThrow()
      expect(warned.lines).toEqual([])
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'answers the mutation as done after a few tries, and logs a warning',
    async () => {
      system.failures = 100

      await expect(mutate()).resolves.toBe('done')

      expect(system.tried).toBe(TRIES_AT_A_RELEASE)
      await expect(fs.readFile(lock, 'utf8')).resolves.toContain(String(process.pid))
      expect(warned.lines).toEqual([
        {
          message: 'Left a Git mutation lock file that could not be removed',
          data: {
            kind: 'not-released',
            lock,
            content: expect.stringContaining(String(process.pid)),
            code: 'EBUSY',
            reason: 'EBUSY: as the test says',
          },
        },
      ])
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'answers a mutation that failed with its own failure, not with the lock’s',
    async () => {
      system.failures = 100

      const failed = runWithGitMutationLock(
        repository,
        () => Promise.reject(new Error('the mutation’s own')),
        { waitLimitMs: WAIT_MS },
      )

      await expect(failed).rejects.toThrow('the mutation’s own')
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'answers an Effect-based mutation as done too',
    async () => {
      system.failures = 100

      const answered = await Effect.runPromise(
        withGitMutationLock(repository, Effect.succeed('done'), {
          waitLimitMs: WAIT_MS,
          refused: (sentence) => sentence,
        }),
      )

      expect(answered).toBe('done')
      expect(warned.lines).toHaveLength(1)
    },
    TEST_TIMEOUT_MS,
  )

  /*
   * A file that is there and cannot be read (one a scanner has open) was taken for another
   * process's, so the release was done with it at once: no other try, and nothing in the log.
   */
  describe('when the file cannot be read to see whose it is', () => {
    /** A mutation whose lock file cannot be read `times` times from its release on. */
    const mutateThenUnreadable = (times: number) =>
      runWithGitMutationLock(
        repository,
        async () => {
          system.unreadable = times
          return 'done'
        },
        { waitLimitMs: WAIT_MS },
      )

    it(
      'tries again, and removes the file once it can be read',
      async () => {
        await expect(mutateThenUnreadable(2)).resolves.toBe('done')

        expect(system.tried).toBe(1)
        await expect(fs.access(lock)).rejects.toThrow()
        expect(warned.lines).toEqual([])
      },
      TEST_TIMEOUT_MS,
    )

    it(
      'answers the mutation as done after a few tries, and logs a warning',
      async () => {
        await expect(mutateThenUnreadable(TRIES_AT_A_RELEASE)).resolves.toBe('done')

        expect(system.unreadable).toBe(0)
        expect(system.tried).toBe(0)
        await expect(fs.readFile(lock, 'utf8')).resolves.toContain(String(process.pid))
        expect(warned.lines).toEqual([
          {
            message: 'Left a Git mutation lock file that could not be removed',
            data: {
              kind: 'not-released',
              lock,
              content: expect.stringContaining(String(process.pid)),
              code: 'EBUSY',
              reason: 'EBUSY: as the test says',
            },
          },
        ])
      },
      TEST_TIMEOUT_MS,
    )
  })

  // The file names this process, which holds no lock for the repository any more.
  it(
    'lets this process’s next mutation take the file it left over, and remove it',
    async () => {
      system.failures = TRIES_AT_A_RELEASE
      await mutate()
      warned.lines.length = 0

      await expect(mutate()).resolves.toBe('done')

      await expect(fs.access(lock)).rejects.toThrow()
      expect(warned.lines).toEqual([
        {
          message: 'Took over a Git mutation lock that its process left behind',
          data: expect.objectContaining({ kind: 'taken-over', why: 'left-by-this-process' }),
        },
      ])
    },
    TEST_TIMEOUT_MS,
  )
})
