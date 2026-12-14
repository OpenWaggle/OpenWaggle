import { spawnSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runWithGitMutationLock } from '../mutation-lock'
import {
  acquireGitMutationFileLock,
  GitMutationLockBusyError,
  type GitMutationLockEvent,
  gitMutationLockFile,
} from '../mutation-lock-file'

const TEST_TIMEOUT_MS = 60_000
const SHORT_WAIT_MS = 400
const LONG_WAIT_MS = 30_000
const READ_ONLY = 0o555
const WRITABLE = 0o755
const NO_ONE_MAY_READ = 0o000
const OLD_ENOUGH_MS = 60_000

type FileSystem = typeof import('node:fs/promises')

/** What making or writing the lock file does next, in place of the system; empty for the system. */
const system = vi.hoisted(() => {
  const state: { open: string[]; write: string[]; opened: number } = {
    open: [],
    write: [],
    opened: 0,
  }
  return state
})

vi.mock('node:fs/promises', async (importOriginal) => {
  const real = await importOriginal<FileSystem & { readonly default: FileSystem }>()
  const failing = (code: string) => Object.assign(new Error(`${code}: as the test says`), { code })
  const open: typeof real.open = async (file, flags, mode) => {
    if (flags !== 'wx' || !String(file).endsWith('openwaggle-mutation.lock')) {
      return real.open(file, flags, mode)
    }
    system.opened += 1
    const refused = system.open.shift()
    if (refused !== undefined) throw failing(refused)
    const handle = await real.open(file, flags, mode)
    const unwritable = system.write.shift()
    if (unwritable === undefined) return handle
    return Object.assign(handle, { writeFile: () => Promise.reject(failing(unwritable)) })
  }
  return { ...real, open, default: { ...real.default, open } }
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
 * What the lock between processes does when its file cannot be made, and what it leaves in the
 * log. Any failure but "the file is there" ran the mutation without the lock and said nothing,
 * and taking a lock over said nothing either.
 */
describe('the Git mutation lock file when it cannot be made, or is taken over', () => {
  let root = ''
  let repository = ''
  let gitDir = ''
  let lock = ''
  const events: GitMutationLockEvent[] = []
  const report = (event: GitMutationLockEvent) => events.push(event)

  beforeEach(async () => {
    root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-lock-fail-')))
    repository = path.join(root, 'repository')
    spawnSync('git', ['init', '--quiet', '-b', 'main', repository])
    gitDir = path.join(repository, '.git')
    lock = gitMutationLockFile(gitDir)
    events.length = 0
    warned.lines.length = 0
    Object.assign(system, { open: [], write: [], opened: 0 })
  })

  afterEach(async () => {
    await fs.chmod(gitDir, WRITABLE)
    await fs.rm(root, { recursive: true, force: true })
  })

  const holderIn = async () => JSON.parse(await fs.readFile(lock, 'utf8'))

  /** A process number no process has: one that has just ended. */
  const endedProcess = () => spawnSync(process.execPath, ['--version']).pid ?? 0

  describe('for a reason that passes', () => {
    it.each(['EMFILE', 'ENFILE', 'EBUSY', 'EAGAIN'])(
      'tries again after %s until the file can be made, and holds the lock then',
      async (code) => {
        system.open.push(code, code)

        const release = await acquireGitMutationFileLock(gitDir, LONG_WAIT_MS, { report })

        await expect(holderIn()).resolves.toMatchObject({ pid: process.pid })
        expect(system.opened).toBe(3)
        expect(events).toEqual([])
        await release()
      },
      TEST_TIMEOUT_MS,
    )

    // On Windows, the name of a file that is being deleted: the folder itself can be written.
    it.each(['EPERM', 'EACCES'])(
      'tries again after %s on the lock’s name alone',
      async (code) => {
        system.open.push(code, code)

        const release = await acquireGitMutationFileLock(gitDir, LONG_WAIT_MS, { report })

        await expect(holderIn()).resolves.toMatchObject({ pid: process.pid })
        expect(events).toEqual([])
        await expect(fs.readdir(gitDir)).resolves.not.toContainEqual(
          expect.stringMatching(/^openwaggle-mutation\.lock\./u),
        )
        await release()
      },
      TEST_TIMEOUT_MS,
    )

    it(
      'refuses the mutation at its limit instead of running it without the lock',
      async () => {
        system.open.push(...Array.from({ length: 100 }, () => 'EMFILE'))
        const ran: string[] = []

        const refused = await runWithGitMutationLock(
          repository,
          async () => {
            ran.push('mutation')
          },
          { waitLimitMs: SHORT_WAIT_MS },
        ).then(
          () => null,
          (error: unknown) => error,
        )

        expect(refused).toBeInstanceOf(GitMutationLockBusyError)
        expect(refused).toMatchObject({
          message: `The lock that keeps other OpenWaggle processes out of the Git repository at ${gitDir} could not be made: EMFILE: as the test says. It was tried for 0 seconds. Nothing was changed. Try again.`,
        })
        expect(ran).toEqual([])
        expect(warned.lines).toEqual([])
      },
      TEST_TIMEOUT_MS,
    )
  })

  describe('where it cannot be made at all', () => {
    it(
      'runs the mutation of a read-only Git directory without the lock, and logs a warning',
      async () => {
        await fs.chmod(gitDir, READ_ONLY)

        const ran = await runWithGitMutationLock(repository, async () => 'ran', {
          waitLimitMs: LONG_WAIT_MS,
        })

        expect(ran).toBe('ran')
        expect(system.opened).toBe(1)
        expect(warned.lines).toEqual([
          {
            message: 'Ran a Git mutation without the lock between OpenWaggle processes',
            data: { kind: 'not-locked', lock, code: 'EACCES', reason: expect.any(String) },
          },
        ])
      },
      TEST_TIMEOUT_MS,
    )

    // The file is made and cannot be written. Left empty, another process would wait for it.
    it(
      'runs the mutation on a full disk without the lock, logs a warning and leaves no file',
      async () => {
        system.write.push('ENOSPC')

        const release = await acquireGitMutationFileLock(gitDir, LONG_WAIT_MS, { report })

        expect(events).toEqual([
          { kind: 'not-locked', lock, code: 'ENOSPC', reason: 'ENOSPC: as the test says' },
        ])
        await expect(fs.access(lock)).rejects.toThrow()
        await release()
      },
      TEST_TIMEOUT_MS,
    )
  })

  describe('that another process left behind', () => {
    it(
      'logs a warning that names the process whose lock was taken over',
      async () => {
        const pid = endedProcess()
        await fs.writeFile(lock, JSON.stringify({ pid }))

        await runWithGitMutationLock(repository, async () => 'ran', { waitLimitMs: LONG_WAIT_MS })

        expect(warned.lines).toEqual([
          {
            message: 'Took over a Git mutation lock that its process left behind',
            data: {
              kind: 'taken-over',
              lock,
              why: 'its-process-ended',
              holder: { pid },
              text: JSON.stringify({ pid }),
            },
          },
        ])
      },
      TEST_TIMEOUT_MS,
    )

    it(
      'says so of a file that names no process, with what the file holds',
      async () => {
        await fs.writeFile(lock, 'not a holder')
        const longAgo = new Date(Date.now() - OLD_ENOUGH_MS)
        await fs.utimes(lock, longAgo, longAgo)

        const release = await acquireGitMutationFileLock(gitDir, LONG_WAIT_MS, { report })

        expect(events).toEqual([
          { kind: 'taken-over', lock, why: 'never-written', holder: null, text: 'not a holder' },
        ])
        await release()
      },
      TEST_TIMEOUT_MS,
    )
  })

  // As another person's process writes it into a repository two people share, under a umask
  // that keeps the file to its owner. Reading it failed, which was taken for "gone again", and
  // the lock was tried for again without end.
  it(
    'waits for a lock file it may not read, and refuses at the limit',
    async () => {
      await fs.writeFile(lock, JSON.stringify({ pid: process.ppid }))
      await fs.chmod(lock, NO_ONE_MAY_READ)

      await expect(acquireGitMutationFileLock(gitDir, SHORT_WAIT_MS, { report })).rejects.toThrow(
        `Another OpenWaggle process (number unknown) is changing the Git repository at ${gitDir} and did not finish within 0 seconds.`,
      )
      expect(events).toEqual([])
    },
    TEST_TIMEOUT_MS,
  )
})
