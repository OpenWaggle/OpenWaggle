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
  commitLfsFiles,
  countLfsDownloads,
  largeContent,
  lfsPointerOf,
  neverDownloaded,
} from './workspace-handoff-lfs.test-support'

/*
 * An LFS file whose bytes no folder on this machine has: a checkout made without downloading
 * them holds the pointer Git stores instead. When a handoff wrote such a file, LFS went to its
 * server for the bytes in the middle of the apply, and the apply failed or waited with it. A
 * handoff now starts no download: the file arrives as the pointer, as the source holds it.
 */
describe('a Workspace handoff of an LFS file whose bytes were never downloaded', () => {
  let temporaryRoot = ''
  let repository = ''
  let target = ''
  let edited = Buffer.alloc(0)
  let committed = Buffer.alloc(0)
  let downloads: Awaited<ReturnType<typeof countLfsDownloads>> | undefined
  const at = (...names: string[]) => path.join(repository, ...names)
  const inTarget = (name: string) => fs.readFile(path.join(target, name), 'utf8')

  /** Two checkouts of a repository with LFS files, whose LFS server serves nothing. */
  beforeEach(async () => {
    ;({ temporaryRoot, repository } = await createHandoffRepository())
    ;({ committed, edited } = await commitLfsFiles(repository))
    target = path.join(temporaryRoot, 'existing')
    await git(repository, ['worktree', 'add', '-b', 'existing', target, 'HEAD'])
    downloads = await countLfsDownloads()
    await git(repository, ['config', 'lfs.url', downloads.url])
  })

  afterEach(async () => {
    await downloads?.close()
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  const capture = (workingPath: string, workspaceId: string) =>
    captureWorkspaceHandoffSeed({ projectPath: repository, workingPath, workspaceId })

  // The source holds another version's pointer, as a checkout that skipped the download leaves it.
  it(
    'brings the pointer the source holds, and asks no server for its bytes',
    async () => {
      const pointer = lfsPointerOf(largeContent())
      await fs.writeFile(at('edited.bin'), pointer)
      const source = await capture(repository, 'never-source')

      await applyWorkspaceHandoffSeed({ projectPath: repository, workingPath: target, ...source })

      await expect(inTarget('edited.bin')).resolves.toBe(pointer)
      await expect(statusOf(target)).resolves.toBe(await statusOf(repository))
      expect(downloads?.started()).toBe(0)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // Neither checkout ever had the committed file's bytes. The source replaces the file.
  it(
    'puts the pointer back when a handoff over a file that was never downloaded is rolled back',
    async () => {
      await neverDownloaded(repository, 'edited.bin', edited)
      await neverDownloaded(target, 'edited.bin', edited)
      const replaced = largeContent()
      await fs.writeFile(at('edited.bin'), replaced)
      const source = await capture(repository, 'never-source')
      const before = await capture(target, 'never-target')
      await applyWorkspaceHandoffSeed({ projectPath: repository, workingPath: target, ...source })
      await expect(fs.readFile(path.join(target, 'edited.bin'))).resolves.toEqual(replaced)

      await restoreWorkspaceHandoffSeed({
        projectPath: repository,
        workingPath: target,
        sourceHead: source.sourceHead,
        appliedSnapshotRef: source.snapshotRef,
        targetSnapshotRef: before.snapshotRef,
      })

      await expect(inTarget('edited.bin')).resolves.toBe(lfsPointerOf(edited))
      await expect(statusOf(target)).resolves.toBe('')
      expect(downloads?.started()).toBe(0)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // The source's checkout never had the committed file's bytes, and holds its pointer.
  it(
    'creates a new worktree with the pointer the source holds, and asks no server',
    async () => {
      await neverDownloaded(repository, 'edited.bin', edited)
      await fs.writeFile(at('old.txt'), 'edited\n')

      const created = await handOffToNewWorktree({ temporaryRoot, repository })

      await expect(fs.readFile(path.join(created, 'edited.bin'), 'utf8')).resolves.toBe(
        lfsPointerOf(edited),
      )
      await expect(fs.readFile(path.join(created, 'committed.bin'))).resolves.toEqual(committed)
      await expect(statusOf(created)).resolves.toBe('M old.txt')
      expect(downloads?.started()).toBe(0)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
