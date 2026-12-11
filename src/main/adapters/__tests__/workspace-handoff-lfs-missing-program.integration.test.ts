import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  applyWorkspaceHandoffSeed,
  captureWorkspaceHandoffSeed,
} from '../git/workspace-handoff-snapshot'
import {
  createHandoffRepository,
  git,
  openWaggleRefs,
  REAL_GIT_TEST_TIMEOUT_MS,
  statusOf,
} from './workspace-handoff-git.test-support'
import { changeLfsFiles, commitLfsFiles } from './workspace-handoff-lfs.test-support'

const LONG_AGO = new Date('2020-01-01T00:00:00Z')
const withoutGitLfs = (workspace: string) =>
  `Files in ${workspace} go through the "lfs" filter, which is marked required, and its program, git-lfs, is not installed or not on the PATH. Install git-lfs, then hand the Workspace off again.`

/*
 * The real Git LFS filter, as `git lfs install` sets it, on a machine whose PATH has no
 * `git-lfs`: a person who cloned the repository with it and opens it where it is not installed.
 */
describe('a Workspace handoff of a repository that uses Git LFS, without git-lfs on the PATH', () => {
  let temporaryRoot = ''
  let repository = ''
  let target = ''
  let committed = Buffer.alloc(0)

  /** Two checkouts with LFS files, each older than its index, like files nobody is writing. */
  beforeEach(async () => {
    ;({ temporaryRoot, repository } = await createHandoffRepository())
    ;({ committed } = await commitLfsFiles(repository))
    target = path.join(temporaryRoot, 'existing')
    await git(repository, ['worktree', 'add', '-b', 'existing', target, 'HEAD'])
    for (const checkout of [repository, target]) {
      for (const name of ['committed.bin', 'edited.bin']) {
        await fs.utimes(path.join(checkout, name), LONG_AGO, LONG_AGO)
      }
      await git(checkout, ['update-index', '-q', '--refresh'])
    }
  })

  afterEach(async () => {
    vi.unstubAllEnvs()
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  /**
   * Leaves on the PATH the one folder Git keeps its own programs in, which has `git` and not
   * `git-lfs`. Answers how to bring the PATH back, for the test's own Git commands.
   */
  async function loseGitLfs() {
    const programs = await git(repository, ['--exec-path'])
    await expect(fs.access(path.join(programs, 'git-lfs'))).rejects.toThrow()
    vi.stubEnv('PATH', programs)
    return () => vi.unstubAllEnvs()
  }

  function capture(workingPath: string, workspaceId: string) {
    return captureWorkspaceHandoffSeed({ projectPath: repository, workingPath, workspaceId })
  }

  it(
    'hands off a checkout whose LFS files nobody edited',
    async () => {
      await fs.writeFile(path.join(repository, 'old.txt'), 'edited\n')
      const findGitLfs = await loseGitLfs()

      const source = await capture(repository, 'lfs-source')
      await applyWorkspaceHandoffSeed({ projectPath: repository, workingPath: target, ...source })

      findGitLfs()
      await expect(fs.readFile(path.join(target, 'old.txt'), 'utf8')).resolves.toBe('edited\n')
      await expect(fs.readFile(path.join(target, 'committed.bin'))).resolves.toEqual(committed)
      await expect(statusOf(target)).resolves.toBe('M old.txt')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'refuses an edited LFS file by naming the filter and git-lfs',
    async () => {
      await changeLfsFiles(repository)
      const findGitLfs = await loseGitLfs()

      await expect(capture(repository, 'lfs-source')).rejects.toThrow(
        withoutGitLfs('this Workspace'),
      )

      findGitLfs()
      await expect(openWaggleRefs(repository)).resolves.toBe('')
      await expect(statusOf(repository)).resolves.toBe('M edited.bin\n?? new.bin')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // git-lfs went missing between the capture and a later apply.
  it(
    'refuses, before it writes the target, an LFS file the target cannot write',
    async () => {
      await changeLfsFiles(repository)
      await fs.writeFile(path.join(repository, 'old.txt'), 'edited\n')
      const source = await capture(repository, 'lfs-source')
      const findGitLfs = await loseGitLfs()

      await expect(
        applyWorkspaceHandoffSeed({ projectPath: repository, workingPath: target, ...source }),
      ).rejects.toThrow(withoutGitLfs('the target Workspace'))

      findGitLfs()
      await expect(statusOf(target)).resolves.toBe('')
      await expect(fs.readFile(path.join(target, 'old.txt'), 'utf8')).resolves.not.toBe('edited\n')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
