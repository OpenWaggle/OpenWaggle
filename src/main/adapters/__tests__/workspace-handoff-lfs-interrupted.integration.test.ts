import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createHandoffRepository,
  git,
  gitAsTester,
  REAL_GIT_TEST_TIMEOUT_MS,
  stageSubmodule,
  statusOf,
} from './workspace-handoff-git.test-support'
import { recordIn, startApp } from './workspace-handoff-interrupted-apply.test-support'
import {
  changeLfsFiles,
  checkOutSubmodules,
  commitLfsFiles,
  countLfsDownloads,
  largeContent,
  POINTER_FIRST_LINE,
  setUpLfsEverywhere,
} from './workspace-handoff-lfs.test-support'

/*
 * A handoff has Git write a file kept with LFS as its pointer, and then gives the file its
 * bytes. Here the app quits between the two: Git is done, and the copy that gives the bytes never
 * starts. Each copy an apply or a rollback makes is one place to quit, and the tests take them in
 * turn, by number. After each, an app that is started again finds the target as it was before the
 * apply, every file with its bytes.
 */

const quit: { before: number; copies: number; reached: () => void } = {
  before: -1,
  copies: 0,
  reached: () => undefined,
}

vi.doMock('../git/workspace-handoff-byte-files', async (importOriginal) => {
  const real = await importOriginal<typeof import('../git/workspace-handoff-byte-files')>()
  const writeCopies: typeof real.writeCopies = (workingPath, files) => {
    if (files.length === 0) return real.writeCopies(workingPath, files)
    quit.copies += 1
    if (quit.copies - 1 !== quit.before) return real.writeCopies(workingPath, files)
    quit.reached()
    return new Promise<void>(() => undefined)
  }
  return { ...real, writeCopies }
})

/** Runs `work` until it is about to make its copy number `copy`, and leaves it there for good. */
async function quitBeforeCopy(copy: number, work: () => Promise<unknown>) {
  const reached = new Promise<string>((resolve) => {
    quit.reached = () => resolve('the app quit')
  })
  quit.before = copy
  quit.copies = 0
  const ended = work().then(
    () => 'it finished',
    (error: unknown) => `it was refused: ${String(error)}`,
  )
  const how = await Promise.race([reached, ended])
  quit.before = -1
  return how
}

/** The copies an apply of the handoff below makes, and the ones its rollback makes. */
const COPIES_OF_APPLY = [0, 1, 2]
const COPIES_OF_ROLLBACK = [0, 1, 2, 3]

describe('a Workspace handoff the app quit in before an LFS file got its bytes', () => {
  let temporaryRoot = ''
  let repository = ''
  let target = ''
  let downloads: Awaited<ReturnType<typeof countLfsDownloads>> | undefined

  /**
   * LFS files in the project and in the submodule `lib`, which `target` has checked out too. The
   * source then has, in both, an edited LFS file and a new one; in `lib` a commit that changes an
   * LFS file, so the handoff moves the target's checkout; and in the project an LFS file edited
   * under assume-unchanged.
   */
  beforeEach(async () => {
    ;({ temporaryRoot, repository } = await createHandoffRepository())
    await setUpLfsEverywhere(temporaryRoot)
    const library = path.join(temporaryRoot, 'lib-origin')
    await git(temporaryRoot, ['init', '-b', 'main', library])
    await commitLfsFiles(library)
    await stageSubmodule(repository, library, 'lib')
    await git(repository, ['commit', '-m', 'add the lib submodule'])
    await commitLfsFiles(repository)
    target = path.join(temporaryRoot, 'existing')
    await git(repository, ['worktree', 'add', '-b', 'existing', target, 'HEAD'])
    await checkOutSubmodules(target)

    const folder = path.join(repository, 'lib')
    await fs.writeFile(path.join(folder, 'committed.bin'), largeContent())
    await git(folder, ['add', 'committed.bin'])
    await gitAsTester(folder, ['commit', '-m', 'another committed file'])
    await changeLfsFiles(folder)
    await changeLfsFiles(repository)
    await git(repository, ['update-index', '--assume-unchanged', 'committed.bin'])
    await fs.writeFile(path.join(repository, 'committed.bin'), largeContent().subarray(1))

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

  /** What a checkout holds: what Git says of it, and each LFS file by its bytes. */
  async function holds(checkout: string) {
    const files = await Promise.all(
      ['committed.bin', 'edited.bin', 'new.bin'].map(async (name) => {
        const bytes = await fs.readFile(path.join(checkout, name)).catch(() => null)
        if (bytes === null) return `${name}: none`
        const pointer = bytes.subarray(0, POINTER_FIRST_LINE.length).toString('latin1')
        if (pointer === POINTER_FIRST_LINE) return `${name}: a pointer`
        return `${name}: ${createHash('sha256').update(bytes).digest('hex')}`
      }),
    )
    return { status: await statusOf(checkout), files }
  }

  async function targetHolds() {
    return {
      project: await holds(target),
      lib: await holds(path.join(target, 'lib')),
      libCommit: await git(path.join(target, 'lib'), ['rev-parse', 'HEAD']),
      flags: await git(target, ['ls-files', '-v', 'committed.bin']),
      record: await recordIn(target),
    }
  }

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

  /** An app that has just started reads the target, as the next handoff does first. */
  async function startAgainAndRead() {
    const again = await startApp()
    await again.capture({ projectPath: repository, workingPath: target, workspaceId: 'again' })
  }

  it.each(COPIES_OF_APPLY)(
    'takes the apply back when the app quit before its copy %i',
    async (copy) => {
      const before = await targetHolds()
      const app = await startApp()
      const { source } = await captureBoth(app)
      await expect(
        quitBeforeCopy(copy, () =>
          app.apply({ projectPath: repository, workingPath: target, ...source }),
        ),
      ).resolves.toBe('the app quit')

      await startAgainAndRead()

      await expect(targetHolds()).resolves.toEqual(before)
      expect(downloads?.started()).toBe(0)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it.each(COPIES_OF_ROLLBACK)(
    'finishes the rollback when the app quit before its copy %i',
    async (copy) => {
      const before = await targetHolds()
      const app = await startApp()
      const { source, own } = await captureBoth(app)
      await app.apply({ projectPath: repository, workingPath: target, ...source })
      await expect(
        quitBeforeCopy(copy, () =>
          app.rollBack({
            projectPath: repository,
            workingPath: target,
            sourceHead: source.sourceHead,
            appliedSnapshotRef: source.snapshotRef,
            targetSnapshotRef: own.snapshotRef,
          }),
        ),
      ).resolves.toBe('the app quit')

      await startAgainAndRead()

      await expect(targetHolds()).resolves.toEqual(before)
      expect(downloads?.started()).toBe(0)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // The numbers above are every copy: with one more, neither stops.
  it(
    'makes no more copies than those',
    async () => {
      const app = await startApp()
      const { source, own } = await captureBoth(app)
      await expect(
        quitBeforeCopy(COPIES_OF_APPLY.length, () =>
          app.apply({ projectPath: repository, workingPath: target, ...source }),
        ),
      ).resolves.toBe('it finished')
      await expect(
        quitBeforeCopy(COPIES_OF_ROLLBACK.length, () =>
          app.rollBack({
            projectPath: repository,
            workingPath: target,
            sourceHead: source.sourceHead,
            appliedSnapshotRef: source.snapshotRef,
            targetSnapshotRef: own.snapshotRef,
          }),
        ),
      ).resolves.toBe('it finished')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // The app that takes the apply back quits too, before the first copy it makes itself.
  it(
    'finishes when the app that was started again quit the same way',
    async () => {
      const before = await targetHolds()
      const app = await startApp()
      const { source, own } = await captureBoth(app)
      await app.apply({ projectPath: repository, workingPath: target, ...source })
      const rollBack = {
        projectPath: repository,
        workingPath: target,
        sourceHead: source.sourceHead,
        appliedSnapshotRef: source.snapshotRef,
        targetSnapshotRef: own.snapshotRef,
      }
      await quitBeforeCopy(0, () => app.rollBack(rollBack))
      const second = await startApp()
      await expect(
        quitBeforeCopy(0, () =>
          second.capture({ projectPath: repository, workingPath: target, workspaceId: 'second' }),
        ),
      ).resolves.toBe('the app quit')

      await startAgainAndRead()

      await expect(targetHolds()).resolves.toEqual(before)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
