import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { restoreWorkspaceHandoffSeed } from '../git/workspace-handoff-restore'
import {
  applyWorkspaceHandoffSeed,
  captureWorkspaceHandoffSeed,
} from '../git/workspace-handoff-snapshot'
import {
  createHandoffRepository,
  git,
  gitAsTester,
  REAL_GIT_TEST_TIMEOUT_MS,
  stageSubmodule,
  statusOf,
} from './workspace-handoff-git.test-support'
import {
  changeLfsFiles,
  checkOutSubmodules,
  commitLfsFiles,
  countLfsDownloads,
  lfsObjectFile,
  lfsObjectId,
  setUpLfsEverywhere,
} from './workspace-handoff-lfs.test-support'

/*
 * A rollback removes the LFS objects the handoff copied into a submodule's repository the target
 * already had. Between the handoff and its rollback a person can have made something there that
 * names one of them: a stash, a commit on another branch, a file staged in another worktree. Each
 * holds the object's pointer and not its bytes. Such an object is kept, and only it.
 */
describe('rolling back a Workspace handoff whose copied LFS objects the target has come to name', () => {
  let temporaryRoot = ''
  let repository = ''
  let folder = ''
  let target = ''
  let lib = ''
  let downloads: Awaited<ReturnType<typeof countLfsDownloads>> | undefined

  /** `lib` is a submodule with LFS files, checked out in the source and in `target`. */
  beforeEach(async () => {
    ;({ temporaryRoot, repository } = await createHandoffRepository())
    await setUpLfsEverywhere(temporaryRoot)
    const library = path.join(temporaryRoot, 'lib-origin')
    await git(temporaryRoot, ['init', '-b', 'main', library])
    await commitLfsFiles(library)
    await stageSubmodule(repository, library, 'lib')
    await git(repository, ['commit', '-m', 'add the lib submodule'])
    folder = path.join(repository, 'lib')
    target = path.join(temporaryRoot, 'existing')
    await git(repository, ['worktree', 'add', '-b', 'existing', target, 'HEAD'])
    await checkOutSubmodules(target)
    lib = path.join(target, 'lib')
    // From here on no repository can get an LFS file's bytes from anywhere but its own disk.
    const lfs = await setUpLfsEverywhere(temporaryRoot)
    downloads = await countLfsDownloads()
    await lfs.serveLfsFrom(downloads.url)
  })

  afterEach(async () => {
    vi.unstubAllEnvs()
    await downloads?.close()
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  async function targetHolds(content: Buffer) {
    const gitDir = await git(lib, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
    const held = await fs.stat(lfsObjectFile(gitDir, lfsObjectId(content))).catch(() => null)
    return held !== null
  }

  /** Hands the source off into the target, lets a person do `between`, then rolls it back. */
  async function handOffThenRollBack(between: () => Promise<void>) {
    const source = await captureWorkspaceHandoffSeed({
      projectPath: repository,
      workingPath: repository,
      workspaceId: 'named-source',
    })
    const own = await captureWorkspaceHandoffSeed({
      projectPath: repository,
      workingPath: target,
      workspaceId: 'named-target',
      incoming: source.snapshotRef,
    })
    await applyWorkspaceHandoffSeed({ projectPath: repository, workingPath: target, ...source })
    await between()
    await restoreWorkspaceHandoffSeed({
      projectPath: repository,
      workingPath: target,
      sourceHead: source.sourceHead,
      appliedSnapshotRef: source.snapshotRef,
      targetSnapshotRef: own.snapshotRef,
    })
    await expect(statusOf(lib)).resolves.toBe('')
    expect(downloads?.started()).toBe(0)
  }

  // A stash that was applied again leaves the files as the handoff wrote them, and keeps both.
  it(
    'keeps the objects a stash names',
    async () => {
      const changed = await changeLfsFiles(folder)

      await handOffThenRollBack(async () => {
        await gitAsTester(lib, ['stash', 'push', '--include-untracked'])
        await gitAsTester(lib, ['stash', 'apply'])
      })

      await expect(targetHolds(changed.edited)).resolves.toBe(true)
      await expect(targetHolds(changed.added)).resolves.toBe(true)
      // The stash can still be read in full.
      await gitAsTester(lib, ['stash', 'pop'])
      await expect(fs.readFile(path.join(lib, 'edited.bin'))).resolves.toEqual(changed.edited)
      await expect(fs.readFile(path.join(lib, 'new.bin'))).resolves.toEqual(changed.added)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // The commit holds the edited file and not the new one, which Git does not track. A tag has
  // no reflog: nothing but the ref itself names the commit.
  it(
    'keeps the object a commit under a ref names, and removes the other',
    async () => {
      const changed = await changeLfsFiles(folder)

      await handOffThenRollBack(async () => {
        const commit = await gitAsTester(lib, ['stash', 'create'])
        await git(lib, ['tag', 'kept', commit])
      })

      await expect(targetHolds(changed.edited)).resolves.toBe(true)
      await expect(targetHolds(changed.added)).resolves.toBe(false)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'keeps the object a file staged in another worktree of the submodule names',
    async () => {
      const changed = await changeLfsFiles(folder)
      const other = path.join(temporaryRoot, 'lib-elsewhere')

      await handOffThenRollBack(async () => {
        await git(lib, ['worktree', 'add', '--detach', other, 'HEAD'])
        await fs.writeFile(path.join(other, 'staged.bin'), changed.added)
        await git(other, ['add', 'staged.bin'])
      })

      await expect(targetHolds(changed.added)).resolves.toBe(true)
      await expect(targetHolds(changed.edited)).resolves.toBe(false)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // The handoff moved the submodule to a commit of the source's, which its reflog now reaches.
  it(
    'keeps the object of a commit the reflog still reaches',
    async () => {
      const changed = await changeLfsFiles(folder)
      await git(folder, ['add', 'edited.bin'])
      await gitAsTester(folder, ['commit', '-m', 'the edited file'])

      await handOffThenRollBack(() => Promise.resolve())

      await expect(git(lib, ['reflog', '--format=%H'])).resolves.toContain(
        await git(folder, ['rev-parse', 'HEAD']),
      )
      await expect(targetHolds(changed.edited)).resolves.toBe(true)
      await expect(targetHolds(changed.added)).resolves.toBe(false)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // A ref that names an object the repository does not have: Git cannot list what is kept.
  it(
    'removes none of them when the repository cannot say what it names',
    async () => {
      const changed = await changeLfsFiles(folder)
      const gitDir = await git(lib, ['rev-parse', '--absolute-git-dir'])

      await handOffThenRollBack(async () => {
        await fs.writeFile(path.join(gitDir, 'refs', 'tags', 'broken'), `${'1'.repeat(40)}\n`)
      })

      await expect(targetHolds(changed.edited)).resolves.toBe(true)
      await expect(targetHolds(changed.added)).resolves.toBe(true)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
