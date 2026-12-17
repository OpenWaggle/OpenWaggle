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
import { installGitDrainProbe } from '../git-mutation-bounds'
import {
  refusedGitMutation,
  runWithGitMutationLock,
  runWithGitNetworkLock,
  withGitMutationLock,
} from '../mutation-lock'
import { GitMutationLockBusyError, gitMutationLockFile } from '../mutation-lock-file'

const TEST_TIMEOUT_MS = 60_000
const SHORT_WAIT_MS = 400
const LONG_WAIT_MS = 30_000
const ALWAYS = 1000

/** The file whose reading fails next, in place of the system, with these codes in turn. */
const system = vi.hoisted(() => {
  const state: { file: string; codes: string[]; read: number } = { file: '', codes: [], read: 0 }
  return state
})

beforeAll(() => {
  installFileSystemOverrides((real) => ({
    readFileString: (file, encoding) => {
      if (file !== system.file) return real.readFileString(file, encoding)
      system.read += 1
      const code = system.codes.shift()
      if (code === undefined) return real.readFileString(file, encoding)
      return Effect.fail(systemFailure({ code, method: 'readFile', path: file }))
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

function git(cwd: string, args: readonly string[]) {
  const ran = spawnSync('git', args, { cwd, encoding: 'utf8' })
  if (ran.status !== 0) throw new Error(ran.stderr)
}

/*
 * A linked worktree says where its repository is in two files: its `.git` file, and `commondir`
 * in the Git directory that names. One that was there and could not be read (too many open
 * files) was read as empty, so the lock's key was the `.git` file or the worktree's own Git
 * directory: the mutation ran with no lock between processes, or with one no other checkout
 * takes, and nothing was logged.
 */
describe('the Git mutation lock of a linked worktree whose pointer cannot be read', () => {
  let root = ''
  let repository = ''
  let linked = ''
  let pointer = ''
  let commonDirFile = ''
  let ownGitDir = ''
  let lock = ''

  beforeEach(async () => {
    root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-lock-pointer-')))
    repository = path.join(root, 'repository')
    linked = path.join(root, 'linked')
    git(root, ['init', '--quiet', '-b', 'main', repository])
    const asTester = ['-c', 'user.name=Tester', '-c', 'user.email=tester@example.com']
    git(repository, [...asTester, 'commit', '--quiet', '--allow-empty', '-m', 'first'])
    git(repository, ['worktree', 'add', '--quiet', '-b', 'linked', linked])
    pointer = path.join(linked, '.git')
    ownGitDir = path.join(repository, '.git', 'worktrees', 'linked')
    commonDirFile = path.join(ownGitDir, 'commondir')
    lock = gitMutationLockFile(path.join(repository, '.git'))
    warned.lines.length = 0
    Object.assign(system, { file: '', codes: [], read: 0 })
  })

  afterEach(async () => {
    installGitDrainProbe(() => false)
    await fs.rm(root, { recursive: true, force: true })
  })

  const unreadable = (file: string, codes: readonly string[]) =>
    Object.assign(system, { file, codes: [...codes], read: 0 })
  const always = (code: string) => Array.from({ length: ALWAYS }, () => code)

  /** Which lock files are there while a mutation of the linked worktree runs. */
  async function locksDuringMutation() {
    const isThere = (file: string) =>
      fs.access(file).then(
        () => true,
        () => false,
      )
    return runWithGitMutationLock(
      linked,
      async () => ({
        ofTheRepository: await isThere(lock),
        ofTheWorktreeAlone: await isThere(gitMutationLockFile(ownGitDir)),
      }),
      { waitLimitMs: LONG_WAIT_MS },
    )
  }

  it.each([
    ['its .git file', () => pointer],
    ['the commondir file it names', () => commonDirFile],
  ])(
    'takes the repository’s lock once %s can be read',
    async (_what, file) => {
      unreadable(file(), ['EMFILE', 'EMFILE'])

      await expect(locksDuringMutation()).resolves.toEqual({
        ofTheRepository: true,
        ofTheWorktreeAlone: false,
      })

      expect(system.read).toBe(3)
      expect(warned.lines).toEqual([])
    },
    TEST_TIMEOUT_MS,
  )

  const refusedAfter = (file: string, after: string) =>
    `${file} says where this checkout's Git repository is, and could not be read: ${after}`

  it(
    'refuses the mutation at its limit, as for a lock another process keeps',
    async () => {
      unreadable(pointer, always('EMFILE'))
      const ran: string[] = []

      const refused = await runWithGitMutationLock(linked, async () => ran.push('mutation'), {
        waitLimitMs: SHORT_WAIT_MS,
      }).then(
        () => null,
        (error: unknown) => error,
      )

      expect(refused).toBeInstanceOf(GitMutationLockBusyError)
      expect(refused).toMatchObject({
        message: refusedAfter(
          pointer,
          'EMFILE: as the test says. Nothing was changed. It was tried for 0 seconds. Try again.',
        ),
      })
      expect(ran).toEqual([])
      expect(system.read).toBeGreaterThan(1)
      expect(warned.lines).toEqual([])
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'answers an Effect-based mutation with its ordinary refusal',
    async () => {
      unreadable(commonDirFile, always('ENFILE'))

      const answer = await Effect.runPromise(
        withGitMutationLock(
          linked,
          Effect.sync(() => 'ran'),
          { waitLimitMs: SHORT_WAIT_MS, refused: refusedGitMutation },
        ),
      )

      expect(answer).toEqual({
        ok: false,
        code: 'unknown',
        message: refusedAfter(
          commonDirFile,
          'ENFILE: as the test says. Nothing was changed. It was tried for 0 seconds. Try again.',
        ),
      })
    },
    TEST_TIMEOUT_MS,
  )

  // Git cannot read that file either, so the mutation has nothing to wait for.
  it(
    'refuses at once for a reason that does not pass',
    async () => {
      unreadable(pointer, always('EACCES'))

      await expect(
        runWithGitMutationLock(linked, async () => 'ran', { waitLimitMs: LONG_WAIT_MS }),
      ).rejects.toThrow(refusedAfter(pointer, 'EACCES: as the test says. Nothing was changed.'))

      expect(system.read).toBe(1)
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'stops trying once the Session Host stops',
    async () => {
      unreadable(pointer, always('EMFILE'))
      installGitDrainProbe(() => true)

      await expect(
        runWithGitMutationLock(linked, async () => 'ran', { waitLimitMs: LONG_WAIT_MS }),
      ).rejects.toThrow(
        refusedAfter(
          pointer,
          'EMFILE: as the test says. Nothing was changed. The Session Host was stopping, so this did not go on trying to read it. Try again.',
        ),
      )
    },
    TEST_TIMEOUT_MS,
  )

  // A fetch or a push is ordered among this process's own alone, and is never refused for it.
  it(
    'runs network work whatever the file says',
    async () => {
      unreadable(pointer, always('EMFILE'))

      await expect(runWithGitNetworkLock(linked, async () => 'ran')).resolves.toBe('ran')
    },
    TEST_TIMEOUT_MS,
  )

  describe('and the Git directory a checkout names when it has no HEAD', () => {
    const NOT_LOCKED = 'Ran a Git mutation without the lock between OpenWaggle processes'

    it.each([
      ['names no Git directory', 'not a pointer\n', () => pointer, 'ENOTDIR'],
      ['names one that is not there', 'gitdir: ../gone\n', () => path.join(root, 'gone'), 'ENOENT'],
    ])(
      'runs the mutation without the lock, with a warning, when the .git file %s',
      async (_what, text, key, code) => {
        await fs.writeFile(pointer, text)

        const ran = await runWithGitMutationLock(linked, async () => 'ran', {
          waitLimitMs: LONG_WAIT_MS,
        })

        expect(ran).toBe('ran')
        expect(warned.lines).toEqual([
          {
            message: NOT_LOCKED,
            data: {
              kind: 'not-locked',
              lock: gitMutationLockFile(key()),
              code,
              reason: expect.any(String),
            },
          },
        ])
      },
      TEST_TIMEOUT_MS,
    )

    it(
      'takes no lock and logs nothing in a folder that is no checkout',
      async () => {
        const folder = path.join(root, 'folder')
        await fs.mkdir(folder)

        const ran = await runWithGitMutationLock(folder, () => fs.readdir(folder), {
          waitLimitMs: LONG_WAIT_MS,
        })

        expect(ran).toEqual([])
        expect(warned.lines).toEqual([])
      },
      TEST_TIMEOUT_MS,
    )
  })
})
