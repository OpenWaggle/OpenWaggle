import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { restoreWorkspaceHandoffSeed } from '../git/workspace-handoff-restore'
import {
  applyWorkspaceHandoffSeed,
  captureWorkspaceHandoffSeed,
} from '../git/workspace-handoff-snapshot'
import {
  createHandoffRepository,
  git,
  handOffToNewWorktree,
  REAL_GIT_TEST_TIMEOUT_MS,
  statusOf,
} from './workspace-handoff-git.test-support'
import {
  changeLfsFiles,
  commitLfsFiles,
  lfsFilesIn,
  storedAsPointer,
} from './workspace-handoff-lfs.test-support'

/*
 * Files kept with Git LFS, with the real git-lfs and no LFS server. Git stores a pointer for
 * such a file and LFS keeps its bytes in the repository's own `lfs` folder, which every worktree
 * of the repository shares: a new or edited file's bytes are there as soon as the capture has
 * read the file, so a worktree of the same repository finds them without a copy.
 */
describe('a Workspace handoff of files kept with Git LFS', () => {
  let temporaryRoot = ''
  let repository = ''
  let committed = Buffer.alloc(0)

  beforeEach(async () => {
    ;({ temporaryRoot, repository } = await createHandoffRepository())
    ;({ committed } = await commitLfsFiles(repository))
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  async function expectTheSourcesFiles(
    target: string,
    changed: { readonly edited: Buffer; readonly added: Buffer },
  ) {
    // The real content, not the pointer Git stores for it.
    await expect(lfsFilesIn(target)).resolves.toEqual({ committed, ...changed })
    await expect(statusOf(target)).resolves.toBe('M edited.bin\n?? new.bin')
    await expect(statusOf(target)).resolves.toBe(await statusOf(repository))
    await expect(git(target, ['diff', '--stat'])).resolves.toBe(
      await git(repository, ['diff', '--stat']),
    )
  }

  it(
    'brings a committed, an edited and a new LFS file into a new worktree',
    async () => {
      const changed = await changeLfsFiles(repository)

      const target = await handOffToNewWorktree({ temporaryRoot, repository })

      await expectTheSourcesFiles(target, changed)
      await expect(storedAsPointer(target, 'HEAD', 'committed.bin')).resolves.toBe(true)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'brings them into an existing checkout, with a staged LFS file staged there too',
    async () => {
      const target = path.join(temporaryRoot, 'existing')
      await git(repository, ['worktree', 'add', '-b', 'existing', target, 'HEAD'])
      const changed = await changeLfsFiles(repository)
      await git(repository, ['add', 'new.bin'])
      const source = await captureWorkspaceHandoffSeed({
        projectPath: repository,
        workingPath: repository,
        workspaceId: 'lfs-source',
      })

      await applyWorkspaceHandoffSeed({ projectPath: repository, workingPath: target, ...source })

      await expect(lfsFilesIn(target)).resolves.toEqual({ committed, ...changed })
      await expect(statusOf(target)).resolves.toBe('M edited.bin\nA  new.bin')
      await expect(statusOf(target)).resolves.toBe(await statusOf(repository))
      await expect(storedAsPointer(target, '', 'new.bin')).resolves.toBe(true)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // Taking a handoff back writes the committed file again. Its bytes are in the LFS folder.
  it.each([
    [
      'rolled back',
      async (target: string, source: { sourceHead: string; snapshotRef: string }, own: string) => {
        await applyWorkspaceHandoffSeed({ projectPath: repository, workingPath: target, ...source })
        await restoreWorkspaceHandoffSeed({
          projectPath: repository,
          workingPath: target,
          sourceHead: source.sourceHead,
          appliedSnapshotRef: source.snapshotRef,
          targetSnapshotRef: own,
        })
      },
    ],
    [
      // The mismatch is an ignore rule added after the capture, as in the refused-apply cases.
      'refused after it wrote them',
      async (target: string, source: { sourceHead: string; snapshotRef: string }) => {
        await fs.writeFile(path.join(repository, '.git', 'info', 'exclude'), 'new.bin\n')
        await expect(
          applyWorkspaceHandoffSeed({ projectPath: repository, workingPath: target, ...source }),
        ).rejects.toThrow('Target Workspace did not match the handoff snapshot after apply.')
      },
    ],
  ])(
    'gives an edited LFS file its committed bytes again when the handoff is %s',
    async (_how, takeBack) => {
      const target = path.join(temporaryRoot, 'existing')
      await git(repository, ['worktree', 'add', '-b', 'existing', target, 'HEAD'])
      const before = await fs.readFile(path.join(target, 'edited.bin'))
      await changeLfsFiles(repository)
      const capture = (workingPath: string, workspaceId: string) =>
        captureWorkspaceHandoffSeed({ projectPath: repository, workingPath, workspaceId })
      const source = await capture(repository, 'lfs-source')
      const own = await capture(target, 'lfs-target')

      await takeBack(target, source, own.snapshotRef)

      await expect(fs.readFile(path.join(target, 'edited.bin'))).resolves.toEqual(before)
      await expect(fs.access(path.join(target, 'new.bin'))).rejects.toThrow()
      await expect(statusOf(target)).resolves.toBe('')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
