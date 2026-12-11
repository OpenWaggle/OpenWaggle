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
  handOffToNewWorktree,
  REAL_GIT_TEST_TIMEOUT_MS,
  stageSubmodule,
  statusOf,
} from './workspace-handoff-git.test-support'
import {
  changeLfsFiles,
  checkOutSubmodules,
  commitLfsFiles,
  countLfsDownloads,
  lfsFilesIn,
  lfsObjectFile,
  lfsObjectId,
  lfsPointerOf,
  neverDownloaded,
  setUpLfsEverywhere,
} from './workspace-handoff-lfs.test-support'

/*
 * Files kept with Git LFS inside a submodule a handoff carries. The submodule's repository in the
 * target is another repository than the source's, with an `lfs` folder of its own, so the bytes
 * of the submodule's LFS files are not there: LFS went to the network for them, in the middle of
 * the apply. A handoff brings them itself, by copy, from the source's repository on disk.
 */
describe('a Workspace handoff of a submodule with files kept with Git LFS', () => {
  let temporaryRoot = ''
  let repository = ''
  let folder = ''
  let committed = Buffer.alloc(0)
  let downloads: Awaited<ReturnType<typeof countLfsDownloads>> | undefined

  /** `lib` is a submodule whose `committed.bin` and `edited.bin` are LFS files, checked out. */
  beforeEach(async () => {
    ;({ temporaryRoot, repository } = await createHandoffRepository())
    const lfs = await setUpLfsEverywhere(temporaryRoot)
    const library = path.join(temporaryRoot, 'lib-origin')
    await git(temporaryRoot, ['init', '-b', 'main', library])
    ;({ committed } = await commitLfsFiles(library))
    await stageSubmodule(repository, library, 'lib')
    await git(repository, ['commit', '-m', 'add the lib submodule'])
    folder = path.join(repository, 'lib')
    await expect(fs.readFile(path.join(folder, 'committed.bin'))).resolves.toEqual(committed)
    // From here on no repository can get an LFS file's bytes from anywhere but its own disk.
    downloads = await countLfsDownloads()
    await lfs.serveLfsFrom(downloads.url)
  })

  afterEach(async () => {
    vi.unstubAllEnvs()
    await downloads?.close()
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  async function expectTheSubmoduleAsInTheSource(
    target: string,
    changed: { readonly edited: Buffer; readonly added: Buffer },
  ) {
    const carried = path.join(target, 'lib')
    // The real content, not the pointer Git stores for it.
    await expect(lfsFilesIn(carried)).resolves.toEqual({ committed, ...changed })
    await expect(statusOf(carried)).resolves.toBe('M edited.bin\n?? new.bin')
    await expect(statusOf(target)).resolves.toBe(await statusOf(repository))
    expect(downloads?.started()).toBe(0)
  }

  /** The LFS object of `content` in the target submodule's own repository: a file of its own. */
  async function expectACopyOf(target: string, content: Buffer) {
    const id = lfsObjectId(content)
    const inSource = lfsObjectFile(path.join(repository, '.git', 'modules', 'lib'), id)
    const gitDir = await git(path.join(target, 'lib'), ['rev-parse', '--absolute-git-dir'])
    const copy = await fs.lstat(lfsObjectFile(gitDir, id))
    expect(copy.isFile()).toBe(true)
    expect(copy.nlink).toBe(1)
    expect(copy.ino).not.toBe((await fs.stat(inSource)).ino)
    await expect(fs.readFile(lfsObjectFile(gitDir, id))).resolves.toEqual(content)
  }

  it(
    'checks the submodule out in a new worktree with its committed, edited and new LFS files',
    async () => {
      const changed = await changeLfsFiles(folder)

      const target = await handOffToNewWorktree({ temporaryRoot, repository })

      await expectTheSubmoduleAsInTheSource(target, changed)
      await expectACopyOf(target, committed)
      await expectACopyOf(target, changed.edited)
      await expectACopyOf(target, changed.added)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'brings the edited and the new LFS file into a submodule an existing checkout has',
    async () => {
      const target = path.join(temporaryRoot, 'existing')
      await git(repository, ['worktree', 'add', '-b', 'existing', target, 'HEAD'])
      // The test's own setup gets the committed files' bytes from the library's folder.
      const lfs = await setUpLfsEverywhere(temporaryRoot)
      await checkOutSubmodules(target)
      await lfs.serveLfsFrom(downloads?.url ?? '')
      const changed = await changeLfsFiles(folder)
      const source = await captureWorkspaceHandoffSeed({
        projectPath: repository,
        workingPath: repository,
        workspaceId: 'lfs-submodule',
      })

      await applyWorkspaceHandoffSeed({ projectPath: repository, workingPath: target, ...source })

      await expectTheSubmoduleAsInTheSource(target, changed)
      await expectACopyOf(target, changed.edited)
      await expectACopyOf(target, changed.added)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // The source's own repository of the submodule never had this file's bytes.
  it(
    'checks out a committed LFS file that was never downloaded as the pointer the source holds',
    async () => {
      await neverDownloaded(folder, 'committed.bin', committed)
      await fs.writeFile(path.join(folder, 'lib.txt'), 'new\n')

      const target = await handOffToNewWorktree({ temporaryRoot, repository })

      await expect(fs.readFile(path.join(target, 'lib', 'committed.bin'), 'utf8')).resolves.toBe(
        lfsPointerOf(committed),
      )
      await expect(statusOf(path.join(target, 'lib'))).resolves.toBe('?? lib.txt')
      expect(downloads?.started()).toBe(0)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
