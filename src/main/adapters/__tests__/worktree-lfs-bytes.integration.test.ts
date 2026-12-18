import fs from 'node:fs/promises'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { systemFailure } from '../git/__tests__/file-system-doubles.test-support'
import {
  installFileSystemOverrides,
  restoreNodePlatformServices,
} from '../../test-support/platform-file-system'
import { createGitWorktree } from '../git/worktree'
import {
  createHandoffRepository,
  git,
  gitAsTester,
  REAL_GIT_TEST_TIMEOUT_MS,
  statusOf,
} from './workspace-handoff-git.test-support'
import { commitLfsFiles } from './workspace-handoff-lfs.test-support'

/**
 * Whether a copy out of the repository's LFS folder fails as one onto a full disk does, and how
 * many copies the disk still has room for first.
 */
const disk = vi.hoisted(() => ({ full: false, roomFor: 0 }))

beforeAll(() => {
  installFileSystemOverrides((real) => ({
    copyFile: (from, to) => {
      const outOfLfs = from.includes(`${path.sep}lfs${path.sep}objects${path.sep}`)
      disk.roomFor -= disk.full && outOfLfs ? 1 : 0
      if (disk.full && outOfLfs && disk.roomFor < 0) {
        const message = 'ENOSPC: no space left on device, copyfile'
        return Effect.fail(
          systemFailure({ code: 'ENOSPC', method: 'copyFile', path: from, message }),
        )
      }
      return real.copyFile(from, to)
    },
  }))
})
afterAll(restoreNodePlatformServices)

const BRANCH = 'ow/session-lfs'
const REFUSAL =
  'The files kept with Git LFS could not be given their content in the new worktree: ENOSPC: no space left on device, copyfile. The worktree was removed again.'

/*
 * The worktree a Session is born in when a handoff waits for it is made without LFS downloads:
 * `git worktree add` writes the LFS files as pointers, and their bytes are copied in right after.
 * When that copy failed, the worktree stayed, half written and with its branch, and the next send
 * ran into both. The worktree and the branch made for it are removed again, and the refusal says
 * why.
 */
describe('a new worktree whose LFS files cannot be given their content', () => {
  let temporaryRoot = ''
  let repository = ''
  let target = ''
  let committed = Buffer.alloc(0)

  beforeEach(async () => {
    ;({ temporaryRoot, repository } = await createHandoffRepository())
    ;({ committed } = await commitLfsFiles(repository))
    target = path.join(temporaryRoot, 'target')
  })

  afterEach(async () => {
    disk.full = false
    disk.roomFor = 0
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  function create() {
    return createGitWorktree(
      repository,
      { path: target, branch: BRANCH, baseRef: 'HEAD' },
      { withoutLfsDownloads: true },
    )
  }

  async function expectNoWorktree() {
    await expect(fs.stat(target)).rejects.toThrow()
    const listed = await git(repository, ['worktree', 'list', '--porcelain'])
    expect(listed.split('\n').filter((line) => line.startsWith('worktree '))).toHaveLength(1)
    await expect(fs.readdir(path.join(repository, '.git', 'worktrees'))).rejects.toThrow()
  }

  it(
    'removes the worktree and the branch made for it, and says why',
    async () => {
      disk.full = true

      await expect(create()).resolves.toEqual({ ok: false, code: 'unknown', message: REFUSAL })

      await expectNoWorktree()
      await expect(git(repository, ['branch', '--list', BRANCH])).resolves.toBe('')
      await expect(statusOf(repository)).resolves.toBe('')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // Git takes a file that has its content, in an index that knows it as a pointer, for a change.
  it(
    'removes a worktree in which one file already had its content',
    async () => {
      disk.full = true
      disk.roomFor = 1

      await expect(create()).resolves.toEqual({ ok: false, code: 'unknown', message: REFUSAL })

      await expectNoWorktree()
      await expect(git(repository, ['branch', '--list', BRANCH])).resolves.toBe('')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'leaves the next try a clean start',
    async () => {
      disk.full = true
      await create()
      disk.full = false

      await expect(create()).resolves.toMatchObject({ ok: true, path: target })

      await expect(fs.readFile(path.join(target, 'committed.bin'))).resolves.toEqual(committed)
      await expect(statusOf(target)).resolves.toBe('')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // A branch that outlived its worktree may carry commits: the worktree goes, the branch stays.
  it(
    'keeps a branch that was there before',
    async () => {
      await git(repository, ['branch', BRANCH])
      await git(repository, ['checkout', '-q', BRANCH])
      await fs.writeFile(path.join(repository, 'old.txt'), 'committed on the branch\n')
      await gitAsTester(repository, ['commit', '--all', '-m', 'on the branch'])
      const onTheBranch = await git(repository, ['rev-parse', 'HEAD'])
      await git(repository, ['checkout', '-q', 'main'])
      disk.full = true

      await expect(create()).resolves.toEqual({ ok: false, code: 'unknown', message: REFUSAL })

      await expectNoWorktree()
      await expect(git(repository, ['rev-parse', BRANCH])).resolves.toBe(onTheBranch)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
