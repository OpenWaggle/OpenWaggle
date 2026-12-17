import { spawnSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { systemFailure } from '../../../adapters/git/__tests__/file-system-doubles.test-support'
import {
  installFileSystemOverrides,
  restoreNodePlatformServices,
} from '../../../test-support/platform-file-system'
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
const ALWAYS = 1000

/** What moving the lock file aside does next, in place of the system, and how often it was tried. */
const system = vi.hoisted(() => {
  const state: { stuck: string[]; moves: number } = { stuck: [], moves: 0 }
  return state
})

beforeAll(() => {
  installFileSystemOverrides((real) => ({
    rename: (from, to) => {
      if (!from.endsWith('openwaggle-mutation.lock')) return real.rename(from, to)
      system.moves += 1
      const code = system.stuck.shift()
      if (code === undefined) return real.rename(from, to)
      return Effect.fail(systemFailure({ code, method: 'rename', path: from }))
    },
  }))
})
afterAll(restoreNodePlatformServices)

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
 * A lock file this process left is taken away at its next mutation. One that could not be moved
 * aside was answered as held, like another process's: the process waited its whole limit for
 * itself and was refused with "Another OpenWaggle process (number <its own>)". No one holds that
 * lock, so what stops the removal is judged as what stops the lock from being made is.
 */
describe('a Git mutation lock file of this process that cannot be taken away', () => {
  let root = ''
  let repository = ''
  let gitDir = ''
  let lock = ''
  const events: GitMutationLockEvent[] = []
  const report = (event: GitMutationLockEvent) => events.push(event)

  beforeEach(async () => {
    root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-lock-stuck-')))
    repository = path.join(root, 'repository')
    spawnSync('git', ['init', '--quiet', '-b', 'main', repository])
    gitDir = path.join(repository, '.git')
    lock = gitMutationLockFile(gitDir)
    events.length = 0
    warned.lines.length = 0
    Object.assign(system, { stuck: [], moves: 0 })
  })

  afterEach(async () => {
    await fs.chmod(gitDir, WRITABLE)
    await fs.rm(root, { recursive: true, force: true })
  })

  const leaveOwnFile = () => fs.writeFile(lock, JSON.stringify({ pid: process.pid }))
  const stuckFor = (code: string) => Array.from({ length: ALWAYS }, () => code)

  // The release cannot remove the file either, so this process leaves it and finds it next time.
  it(
    'runs the next mutation without the lock, with a warning, once the Git directory is read-only',
    async () => {
      await runWithGitMutationLock(repository, () => fs.chmod(gitDir, READ_ONLY), {
        waitLimitMs: LONG_WAIT_MS,
      })
      await expect(fs.readFile(lock, 'utf8')).resolves.toContain(String(process.pid))
      warned.lines.length = 0

      const ran = await runWithGitMutationLock(repository, async () => 'ran', {
        waitLimitMs: SHORT_WAIT_MS,
      })

      expect(ran).toBe('ran')
      expect(warned.lines).toEqual([
        {
          message: 'Ran a Git mutation without the lock between OpenWaggle processes',
          data: { kind: 'not-locked', lock, code: 'EACCES', reason: expect.any(String) },
        },
      ])
    },
    TEST_TIMEOUT_MS,
  )

  // EPERM is what Windows answers while a scanner has the file open: the folder can be written.
  it.each(['EBUSY', 'EPERM'])(
    'is tried for to the limit after %s, and the refusal says whose the file is',
    async (code) => {
      await leaveOwnFile()
      system.stuck = stuckFor(code)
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
        message: `The lock file ${lock} is this OpenWaggle process's own, left by an earlier change of the Git repository at ${gitDir}, and could not be removed: ${code}: as the test says. It was tried for 0 seconds. Nothing was changed. Try again. If this goes on, delete that file.`,
      })
      expect(ran).toEqual([])
      expect(system.moves).toBeGreaterThan(1)
      expect(warned.lines).toEqual([])
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'is taken away, and the lock taken, once the file can be moved',
    async () => {
      await leaveOwnFile()
      system.stuck = ['EBUSY', 'EBUSY']

      const release = await acquireGitMutationFileLock(gitDir, LONG_WAIT_MS, { report })

      expect(system.moves).toBe(3)
      expect(events).toMatchObject([{ kind: 'taken-over', why: 'left-by-this-process' }])
      await release()
      await expect(fs.access(lock)).rejects.toThrow()
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'is not tried for once the Session Host stops',
    async () => {
      await leaveOwnFile()
      system.stuck = stuckFor('EBUSY')

      await expect(
        acquireGitMutationFileLock(gitDir, LONG_WAIT_MS, { report, isHostStopping: () => true }),
      ).rejects.toThrow(
        `and could not be removed: EBUSY: as the test says. The Session Host was stopping, so this did not go on trying to remove it. Nothing was changed. Try again.`,
      )
    },
    TEST_TIMEOUT_MS,
  )

  // Its process may have ended a moment ago, or the number may be another program's by now.
  it(
    'is still waited for, as one that is held, when another process left it',
    async () => {
      const pid = spawnSync(process.execPath, ['--version']).pid ?? 0
      await fs.writeFile(lock, JSON.stringify({ pid }))
      system.stuck = stuckFor('EBUSY')

      await expect(acquireGitMutationFileLock(gitDir, SHORT_WAIT_MS, { report })).rejects.toThrow(
        `Another OpenWaggle process (number ${String(pid)}) is changing the Git repository at ${gitDir} and did not finish within 0 seconds.`,
      )
      expect(events).toEqual([])
    },
    TEST_TIMEOUT_MS,
  )
})
