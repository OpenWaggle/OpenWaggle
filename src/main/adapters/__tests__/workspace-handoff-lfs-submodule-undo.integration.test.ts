import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createHandoffRepository,
  filesUnder,
  git,
  REAL_GIT_TEST_TIMEOUT_MS,
  stageSubmodule,
  statusOf,
} from './workspace-handoff-git.test-support'
import {
  recordIn,
  startApp,
  stoppedAfter,
} from './workspace-handoff-interrupted-apply.test-support'
import {
  changeLfsFiles,
  checkOutSubmodules,
  commitLfsFiles,
  countLfsDownloads,
  lfsObjectFile,
  lfsObjectId,
  setUpLfsEverywhere,
} from './workspace-handoff-lfs.test-support'

const SUBMODULE_FILES_WRITTEN = 'submodule lib handoff worktree patch'
const SUBMODULE_INDEX_BACK = 'submodule lib index undo patch'

/*
 * A handoff copies the bytes of a submodule's edited and new LFS files into the submodule's
 * repository in the target. When the handoff was taken back, the copies stayed in a repository
 * the target already had, where nothing named them any more. Taking it back now removes the
 * objects the handoff copied, by the names it recorded before it copied them, and no other.
 */
describe('taking back a Workspace handoff that copied LFS objects into a submodule the target had', () => {
  let temporaryRoot = ''
  let repository = ''
  let folder = ''
  let target = ''
  let committed = Buffer.alloc(0)
  let downloads: Awaited<ReturnType<typeof countLfsDownloads>> | undefined

  /** `lib` is a submodule with LFS files, checked out in the source and in `target`. */
  beforeEach(async () => {
    ;({ temporaryRoot, repository } = await createHandoffRepository())
    await setUpLfsEverywhere(temporaryRoot)
    const library = path.join(temporaryRoot, 'lib-origin')
    await git(temporaryRoot, ['init', '-b', 'main', library])
    ;({ committed } = await commitLfsFiles(library))
    await stageSubmodule(repository, library, 'lib')
    await git(repository, ['commit', '-m', 'add the lib submodule'])
    folder = path.join(repository, 'lib')
    target = path.join(temporaryRoot, 'existing')
    await git(repository, ['worktree', 'add', '-b', 'existing', target, 'HEAD'])
    await checkOutSubmodules(target)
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

  /**
   * Every object, and every folder of them, in the LFS folder the target's repository of the
   * submodule has. LFS keeps files of its own beside them, in `lfs/tmp`, which are not listed.
   */
  async function lfsObjectsOfTarget() {
    const gitDir = await git(path.join(target, 'lib'), ['rev-parse', '--absolute-git-dir'])
    return filesUnder(path.join(gitDir, 'lfs', 'objects'))
  }

  async function targetHolds(content: Buffer) {
    const gitDir = await git(path.join(target, 'lib'), ['rev-parse', '--absolute-git-dir'])
    const held = await fs.stat(lfsObjectFile(gitDir, lfsObjectId(content))).catch(() => null)
    return held !== null
  }

  /** The source's and the target's snapshot, as a handoff into a checkout that exists takes them. */
  async function captureBoth(app: Awaited<ReturnType<typeof startApp>>) {
    const source = await app.capture({
      projectPath: repository,
      workingPath: repository,
      workspaceId: 'lfs-source',
    })
    const own = await app.capture({
      projectPath: repository,
      workingPath: target,
      workspaceId: 'lfs-target',
      incoming: source.snapshotRef,
    })
    return { source, own }
  }

  it(
    'removes, in a rollback, the objects the handoff copied, and leaves the ones the target had',
    async () => {
      const changed = await changeLfsFiles(folder)
      const before = await lfsObjectsOfTarget()
      const app = await startApp()
      const { source, own } = await captureBoth(app)
      await app.apply({ projectPath: repository, workingPath: target, ...source })
      await expect(targetHolds(changed.edited)).resolves.toBe(true)
      await expect(targetHolds(changed.added)).resolves.toBe(true)

      await app.rollBack({
        projectPath: repository,
        workingPath: target,
        sourceHead: source.sourceHead,
        appliedSnapshotRef: source.snapshotRef,
        targetSnapshotRef: own.snapshotRef,
      })

      await expect(lfsObjectsOfTarget()).resolves.toEqual(before)
      await expect(targetHolds(committed)).resolves.toBe(true)
      await expect(statusOf(path.join(target, 'lib'))).resolves.toBe('')
      await expect(fs.readFile(path.join(target, 'lib', 'committed.bin'))).resolves.toEqual(
        committed,
      )
      expect(downloads?.started()).toBe(0)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // The new file holds the bytes of a committed one: the target has that object, and it is its own.
  it(
    'leaves, in a rollback, an object the target already had that the handoff uses too',
    async () => {
      await fs.writeFile(path.join(folder, 'new.bin'), committed)
      const before = await lfsObjectsOfTarget()
      const app = await startApp()
      const { source, own } = await captureBoth(app)
      await app.apply({ projectPath: repository, workingPath: target, ...source })
      await expect(fs.readFile(path.join(target, 'lib', 'new.bin'))).resolves.toEqual(committed)

      await app.rollBack({
        projectPath: repository,
        workingPath: target,
        sourceHead: source.sourceHead,
        appliedSnapshotRef: source.snapshotRef,
        targetSnapshotRef: own.snapshotRef,
      })

      await expect(targetHolds(committed)).resolves.toBe(true)
      await expect(lfsObjectsOfTarget()).resolves.toEqual(before)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // The target ignores, for itself alone, a file of the name the handoff brings a new file under.
  it(
    'removes them when the apply is refused after it copied them',
    async () => {
      const changed = await changeLfsFiles(folder)
      const gitDir = await git(path.join(target, 'lib'), ['rev-parse', '--absolute-git-dir'])
      await fs.mkdir(path.join(gitDir, 'info'), { recursive: true })
      await fs.writeFile(path.join(gitDir, 'info', 'exclude'), 'new.bin\n')
      await fs.writeFile(path.join(target, 'lib', 'new.bin'), 'of the target\n')
      const before = await lfsObjectsOfTarget()
      const app = await startApp()
      const { source } = await captureBoth(app)

      await expect(
        app.apply({ projectPath: repository, workingPath: target, ...source }),
      ).rejects.toThrow('submodule lib handoff worktree patch')

      await expect(targetHolds(changed.edited)).resolves.toBe(false)
      await expect(lfsObjectsOfTarget()).resolves.toEqual(before)
      await expect(fs.readFile(path.join(target, 'lib', 'new.bin'), 'utf8')).resolves.toBe(
        'of the target\n',
      )
      await expect(recordIn(target)).resolves.toBe('')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'removes them when the app quit in the middle of the apply and the checkout is opened again',
    async () => {
      const changed = await changeLfsFiles(folder)
      const before = await lfsObjectsOfTarget()
      const app = await startApp()
      const { source } = await captureBoth(app)
      await stoppedAfter(SUBMODULE_FILES_WRITTEN, () =>
        app.apply({ projectPath: repository, workingPath: target, ...source }),
      )
      await expect(targetHolds(changed.edited)).resolves.toBe(true)

      const again = await startApp()
      await again.capture({ projectPath: repository, workingPath: target, workspaceId: 'again' })

      await expect(lfsObjectsOfTarget()).resolves.toEqual(before)
      await expect(targetHolds(committed)).resolves.toBe(true)
      await expect(statusOf(path.join(target, 'lib'))).resolves.toBe('')
      await expect(recordIn(target)).resolves.toBe('')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // The app quit in the rollback once the submodule's files and index were back.
  it(
    'removes them when the app quit in the middle of the rollback',
    async () => {
      const changed = await changeLfsFiles(folder)
      const before = await lfsObjectsOfTarget()
      const app = await startApp()
      const { source, own } = await captureBoth(app)
      await app.apply({ projectPath: repository, workingPath: target, ...source })
      await stoppedAfter(SUBMODULE_INDEX_BACK, () =>
        app.rollBack({
          projectPath: repository,
          workingPath: target,
          sourceHead: source.sourceHead,
          appliedSnapshotRef: source.snapshotRef,
          targetSnapshotRef: own.snapshotRef,
        }),
      )
      await expect(targetHolds(changed.edited)).resolves.toBe(true)

      const again = await startApp()
      await again.capture({ projectPath: repository, workingPath: target, workspaceId: 'again' })

      await expect(lfsObjectsOfTarget()).resolves.toEqual(before)
      await expect(statusOf(path.join(target, 'lib'))).resolves.toBe('')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
