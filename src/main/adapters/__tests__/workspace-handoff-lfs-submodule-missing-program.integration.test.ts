import { workspaceFolderName } from '../git/workspace-handoff-submodule-refusal'
import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  applyWorkspaceHandoffSeed,
  captureWorkspaceHandoffSeed,
} from '../git/workspace-handoff-snapshot'
import { createGitWorktree } from '../git/worktree'
import {
  createHandoffRepository,
  git,
  gitAsTester,
  openWaggleRefs,
  REAL_GIT_TEST_TIMEOUT_MS,
  stageSubmodule,
  statusOf,
} from './workspace-handoff-git.test-support'
import {
  changeLfsFiles,
  checkOutSubmodules,
  commitLfsFiles,
  setUpLfsEverywhere,
} from './workspace-handoff-lfs.test-support'

const LONG_AGO = new Date('2020-01-01T00:00:00Z')
const RECORD_REFS = ['for-each-ref', '--format=%(refname)', 'refs/worktree']
const withoutGitLfs = async (role: string, workspace: string) =>
  `Files in submodule lib of the ${role} Workspace (${await workspaceFolderName(workspace)}) go through the "lfs" filter, which is marked required, and its program, git-lfs, is not installed or not on the PATH. Install git-lfs, then hand the Workspace off again.`

/*
 * A submodule whose files are kept with Git LFS, on a machine whose PATH has no `git-lfs`. Git
 * stopped in the middle of the carry, after the handoff had written the project, and the person
 * read Git's own "smudge filter lfs failed". The carry is refused before anything is written, by
 * the sentence the project's files get, which names the submodule and the Workspace.
 */
describe('a Workspace handoff of a submodule that uses Git LFS, without git-lfs on the PATH', () => {
  let temporaryRoot = ''
  let repository = ''
  let folder = ''

  /** `lib` is a submodule whose `committed.bin` and `edited.bin` are LFS files, checked out. */
  beforeEach(async () => {
    ;({ temporaryRoot, repository } = await createHandoffRepository())
    await setUpLfsEverywhere(temporaryRoot)
    const library = path.join(temporaryRoot, 'lib-origin')
    await git(temporaryRoot, ['init', '-b', 'main', library])
    await commitLfsFiles(library)
    await fs.writeFile(path.join(library, 'lib.txt'), 'one\n')
    await git(library, ['add', 'lib.txt'])
    await gitAsTester(library, ['commit', '-m', 'a text file'])
    await stageSubmodule(repository, library, 'lib')
    await git(repository, ['commit', '-m', 'add the lib submodule'])
    folder = path.join(repository, 'lib')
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
    return async () => {
      vi.unstubAllEnvs()
      // The stand-in for the person's settings went with the PATH: it is put back.
      await setUpLfsEverywhere(temporaryRoot)
    }
  }

  /** Makes a checkout's LFS files older than its index, like files nobody is writing. */
  async function settle(checkout: string) {
    for (const name of ['committed.bin', 'edited.bin']) {
      await fs.utimes(path.join(checkout, name), LONG_AGO, LONG_AGO)
    }
    await git(checkout, ['update-index', '-q', '--refresh'])
  }

  /** Another checkout of the repository at its HEAD, with the submodule checked out. */
  async function existingCheckout() {
    const target = path.join(temporaryRoot, 'existing')
    await git(repository, ['worktree', 'add', '-b', 'existing', target, 'HEAD'])
    await checkOutSubmodules(target)
    return target
  }

  function capture() {
    return captureWorkspaceHandoffSeed({
      projectPath: repository,
      workingPath: repository,
      workspaceId: 'lfs-submodule',
    })
  }

  it(
    'refuses to capture an edited LFS file of the submodule, by naming the submodule',
    async () => {
      await changeLfsFiles(folder)
      const findGitLfs = await loseGitLfs()

      await expect(capture()).rejects.toThrow(await withoutGitLfs('source', repository))

      await findGitLfs()
      await expect(openWaggleRefs(repository)).resolves.toBe('')
      await expect(openWaggleRefs(folder)).resolves.toBe('')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // git-lfs went missing between the capture and a later apply.
  it(
    'refuses, before it writes anything, a submodule a new worktree would check out',
    async () => {
      await fs.writeFile(path.join(repository, 'old.txt'), 'edited\n')
      await fs.writeFile(path.join(folder, 'lib.txt'), 'edited\n')
      const source = await capture()
      const target = path.join(temporaryRoot, 'target')
      const created = await createGitWorktree(
        repository,
        { path: target, branch: 'ow/session-lfs', baseRef: source.sourceHead },
        { withoutLfsDownloads: true },
      )
      expect(created.ok).toBe(true)
      const findGitLfs = await loseGitLfs()

      await expect(
        applyWorkspaceHandoffSeed({ projectPath: repository, workingPath: target, ...source }),
      ).rejects.toThrow(await withoutGitLfs('target', target))

      await findGitLfs()
      await expect(statusOf(target)).resolves.toBe('')
      await expect(fs.readdir(path.join(target, 'lib'))).resolves.toEqual([])
      await expect(git(target, RECORD_REFS)).resolves.toBe('')
      const gitDir = await git(target, ['rev-parse', '--absolute-git-dir'])
      await expect(fs.access(path.join(gitDir, 'modules'))).rejects.toThrow()
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'refuses, before it writes anything, an edited LFS file for a submodule the target has',
    async () => {
      const target = await existingCheckout()
      // Git can tell the target's files from its index without the filter.
      await settle(path.join(target, 'lib'))
      await changeLfsFiles(folder)
      await fs.writeFile(path.join(repository, 'old.txt'), 'edited\n')
      const source = await capture()
      const findGitLfs = await loseGitLfs()

      await expect(
        applyWorkspaceHandoffSeed({ projectPath: repository, workingPath: target, ...source }),
      ).rejects.toThrow(await withoutGitLfs('target', target))

      await findGitLfs()
      await expect(statusOf(target)).resolves.toBe('')
      await expect(statusOf(path.join(target, 'lib'))).resolves.toBe('')
      await expect(fs.readFile(path.join(target, 'old.txt'), 'utf8')).resolves.toBe('moved\n')
      await expect(git(target, RECORD_REFS)).resolves.toBe('')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // Git cannot tell whether the target's file is edited without the filter.
  it(
    'refuses a target whose submodule has an LFS file Git cannot read',
    async () => {
      const target = await existingCheckout()
      await settle(path.join(target, 'lib'))
      await fs.writeFile(path.join(folder, 'lib.txt'), 'edited\n')
      const source = await capture()
      await fs.utimes(path.join(target, 'lib', 'edited.bin'), new Date(), new Date())
      const findGitLfs = await loseGitLfs()

      await expect(
        applyWorkspaceHandoffSeed({ projectPath: repository, workingPath: target, ...source }),
      ).rejects.toThrow(await withoutGitLfs('target', target))

      await findGitLfs()
      await expect(statusOf(path.join(target, 'lib'))).resolves.toBe('')
      await expect(git(target, RECORD_REFS)).resolves.toBe('')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // The target's HEAD has no such submodule, and no folder for it.
  it(
    'refuses, before it writes anything, a submodule the handoff adds',
    async () => {
      const second = path.join(temporaryRoot, 'second-origin')
      await git(temporaryRoot, ['init', '-b', 'main', second])
      await commitLfsFiles(second)
      await stageSubmodule(repository, second, 'second')
      const source = await capture()
      const target = path.join(temporaryRoot, 'target')
      await git(repository, ['worktree', 'add', '-b', 'target', target, 'HEAD'])
      const findGitLfs = await loseGitLfs()

      await expect(
        applyWorkspaceHandoffSeed({ projectPath: repository, workingPath: target, ...source }),
      ).rejects.toThrow(
        (await withoutGitLfs('target', target)).replace('submodule lib', 'submodule second'),
      )

      await findGitLfs()
      await expect(statusOf(target)).resolves.toBe('')
      await expect(fs.access(path.join(target, 'second'))).rejects.toThrow()
      await expect(git(target, RECORD_REFS)).resolves.toBe('')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // Git writes none of the submodule's LFS files: it never asks for the filter.
  it(
    'carries a new commit and an edit that touch no LFS file',
    async () => {
      const target = await existingCheckout()
      await settle(folder)
      await settle(path.join(target, 'lib'))
      await fs.writeFile(path.join(folder, 'lib.txt'), 'two\n')
      await gitAsTester(folder, ['commit', '--all', '-m', 'two'])
      await fs.writeFile(path.join(folder, 'lib.txt'), 'edited\n')
      const findGitLfs = await loseGitLfs()

      const source = await capture()
      await applyWorkspaceHandoffSeed({ projectPath: repository, workingPath: target, ...source })

      await findGitLfs()
      const carried = path.join(target, 'lib')
      await expect(fs.readFile(path.join(carried, 'lib.txt'), 'utf8')).resolves.toBe('edited\n')
      await expect(git(carried, ['rev-parse', 'HEAD'])).resolves.toBe(
        await git(folder, ['rev-parse', 'HEAD']),
      )
      await expect(statusOf(carried)).resolves.toBe('M lib.txt')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
