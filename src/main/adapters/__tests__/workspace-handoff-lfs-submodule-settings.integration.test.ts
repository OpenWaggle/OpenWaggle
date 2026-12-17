import { workspaceFolderName } from '../git/workspace-handoff-submodule-refusal'
import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runGit } from '../git/run-git'
import {
  applyWorkspaceHandoffSeed,
  captureWorkspaceHandoffSeed,
} from '../git/workspace-handoff-snapshot'
import {
  createHandoffRepository,
  git,
  handOffToNewWorktree,
  REAL_GIT_TEST_TIMEOUT_MS,
  stageSubmodule,
  statusOf,
} from './workspace-handoff-git.test-support'
import {
  changeLfsFiles,
  commitLfsFiles,
  countLfsDownloads,
  lfsFilesIn,
  POINTER_FIRST_LINE,
  setUpLfsIn,
} from './workspace-handoff-lfs.test-support'

const OWN_LFS_SETTINGS = ['config', '--local', '--get-regexp', String.raw`^(filter\.lfs|lfs)\.`]
const OTHER_SETTINGS = [
  'config',
  '--local',
  '--get-regexp',
  String.raw`^(user|filter\.other|core\.autocrlf|branch)\.?`,
]
const NO_SETTING = 1

/*
 * Git LFS set up in a submodule alone, as `git lfs install --local` run inside it leaves it: the
 * four filter settings are in that submodule's repository and nowhere else. The repository a
 * handoff created for the submodule in the target had none of them, so its LFS files arrived as
 * the pointers Git stores. The handoff copies the LFS settings, and no other, to it.
 */
describe('a Workspace handoff of a submodule that alone has Git LFS set up', () => {
  let temporaryRoot = ''
  let repository = ''
  let folder = ''
  let committed = Buffer.alloc(0)
  let downloads: Awaited<ReturnType<typeof countLfsDownloads>> | undefined

  beforeEach(async () => {
    ;({ temporaryRoot, repository } = await createHandoffRepository())
    // No setting of the person's or of the machine's sets LFS up while the test runs.
    const nothing = path.join(temporaryRoot, 'gitconfig-of-the-test')
    await fs.writeFile(nothing, '')
    vi.stubEnv('GIT_CONFIG_GLOBAL', nothing)
    vi.stubEnv('GIT_CONFIG_SYSTEM', nothing)
    const library = path.join(temporaryRoot, 'lib-origin')
    await git(temporaryRoot, ['init', '-b', 'main', library])
    ;({ committed } = await commitLfsFiles(library))
    await stageSubmodule(repository, library, 'lib')
    await git(repository, ['commit', '-m', 'add the lib submodule'])
    folder = path.join(repository, 'lib')
    await expect(fs.readFile(path.join(folder, 'committed.bin'), 'utf8')).resolves.toContain(
      POINTER_FIRST_LINE,
    )
    // The person sets LFS up in the submodule alone, and gets its files' bytes.
    await setUpLfsIn(folder)
    downloads = await countLfsDownloads()
    await git(folder, ['config', 'lfs.url', downloads.url])
    await fs.cp(
      path.join(library, '.git', 'lfs'),
      path.join(repository, '.git', 'modules', 'lib', 'lfs'),
      { recursive: true },
    )
    await fs.rm(path.join(folder, 'committed.bin'))
    await fs.rm(path.join(folder, 'edited.bin'))
    await git(folder, ['checkout', '--', '.'])
    await expect(fs.readFile(path.join(folder, 'committed.bin'))).resolves.toEqual(committed)
    expect(downloads.started()).toBe(0)
  })

  afterEach(async () => {
    vi.unstubAllEnvs()
    await downloads?.close()
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  it(
    'checks the submodule out in a new worktree with the content of its LFS files',
    async () => {
      const changed = await changeLfsFiles(folder)

      const target = await handOffToNewWorktree({ temporaryRoot, repository })

      const carried = path.join(target, 'lib')
      await expect(lfsFilesIn(carried)).resolves.toEqual({ committed, ...changed })
      await expect(statusOf(carried)).resolves.toBe('M edited.bin\n?? new.bin')
      await expect(statusOf(target)).resolves.toBe(await statusOf(repository))
      expect(downloads?.started()).toBe(0)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'gives the repository it creates the LFS settings of the source’s, each value of them',
    async () => {
      // A key with two values, one of which starts with a dash, and a key written alone.
      await git(folder, ['config', '--add', 'lfs.openwaggle-test', 'first'])
      await git(folder, ['config', '--add', '--', 'lfs.openwaggle-test', '-second value'])
      await git(folder, ['config', 'lfs.https://example.invalid/info/lfs.access', 'basic'])
      await git(folder, ['config', '--unset', 'filter.lfs.required'])
      await fs.appendFile(
        path.join(repository, '.git', 'modules', 'lib', 'config'),
        '[filter "lfs"]\n\trequired\n',
      )
      await fs.writeFile(path.join(folder, 'lib.txt'), 'new\n')

      const target = await handOffToNewWorktree({ temporaryRoot, repository })

      const carried = path.join(target, 'lib')
      // Git writes a setting into the section its key has, so the order of the keys differs.
      const settingsOf = async (checkout: string) =>
        (await git(checkout, OWN_LFS_SETTINGS)).split('\n').toSorted()
      const inSource = await settingsOf(folder)
      expect(inSource).toContain('filter.lfs.required')
      await expect(settingsOf(carried)).resolves.toEqual(
        inSource.map((line) => (line === 'filter.lfs.required' ? `${line} true` : line)),
      )
      await expect(git(carried, ['config', '--get-all', 'lfs.openwaggle-test'])).resolves.toBe(
        'first\n-second value',
      )
      await expect(fs.readFile(path.join(carried, 'committed.bin'))).resolves.toEqual(committed)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'gives it no other setting the source’s repository keeps for itself',
    async () => {
      await git(folder, ['config', 'user.name', 'Somebody Else'])
      await git(folder, ['config', 'filter.other.clean', 'cat'])
      await git(folder, ['config', 'core.autocrlf', 'input'])
      await fs.writeFile(path.join(folder, 'lib.txt'), 'new\n')
      await expect(runGit(folder, OTHER_SETTINGS)).resolves.toMatchObject({ code: 0 })

      const target = await handOffToNewWorktree({ temporaryRoot, repository })

      await expect(runGit(path.join(target, 'lib'), OTHER_SETTINGS)).resolves.toMatchObject({
        code: NO_SETTING,
        stdout: '',
      })
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // The settings the carry copies name a program this machine does not have.
  it(
    'refuses, before it writes anything, when the copied settings need a git-lfs that is missing',
    async () => {
      await fs.writeFile(path.join(folder, 'lib.txt'), 'new\n')
      const source = await captureWorkspaceHandoffSeed({
        projectPath: repository,
        workingPath: repository,
        workspaceId: 'lfs-settings',
      })
      const target = path.join(temporaryRoot, 'target')
      await git(repository, ['worktree', 'add', '-b', 'target', target, 'HEAD'])
      const programs = await git(repository, ['--exec-path'])
      await expect(fs.access(path.join(programs, 'git-lfs'))).rejects.toThrow()
      vi.stubEnv('PATH', programs)

      await expect(
        applyWorkspaceHandoffSeed({ projectPath: repository, workingPath: target, ...source }),
      ).rejects.toThrow(
        `Files in submodule lib of the target Workspace (${await workspaceFolderName(target)}) go through the "lfs" filter, which is marked required, and its program, git-lfs, is not installed or not on the PATH.`,
      )

      await expect(fs.readdir(path.join(target, 'lib'))).resolves.toEqual([])
      const gitDir = path.join(repository, '.git', 'worktrees', 'target')
      await expect(fs.stat(path.join(gitDir, 'HEAD'))).resolves.toBeDefined()
      await expect(fs.access(path.join(gitDir, 'modules'))).rejects.toThrow()
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
