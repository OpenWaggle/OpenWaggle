import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { restoreWorkspaceHandoffSeed } from '../git/workspace-handoff-restore'
import {
  applyWorkspaceHandoffSeed,
  captureWorkspaceHandoffSeed,
} from '../git/workspace-handoff-snapshot'
import { applyWorktreeDelta } from '../git/workspace-handoff-worktree-delta'
import {
  createHandoffRepository,
  git,
  handOffToNewWorktree,
  REAL_GIT_TEST_TIMEOUT_MS,
  statusOf,
} from './workspace-handoff-git.test-support'

/*
 * On a disk that ignores case (macOS and Windows by default), a rename from old.txt to OLD.txt
 * was refused: "error: OLD.txt: already exists in working directory". On a disk that tells the two
 * names apart these pass with or without the fix.
 */
describe('a Workspace handoff with a rename that only changes case', () => {
  let temporaryRoot = ''
  let repository = ''

  beforeEach(async () => {
    ;({ temporaryRoot, repository } = await createHandoffRepository())
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  /** Renames a file and a folder by case alone, staged, and edits the renamed file. */
  async function renameByCase() {
    await git(repository, ['mv', 'old.txt', 'OLD.txt'])
    await git(repository, ['mv', 'src', 'src-moving'])
    await git(repository, ['mv', 'src-moving', 'Src'])
    await fs.appendFile(path.join(repository, 'OLD.txt'), 'edited\n')
  }

  it(
    'carries the new names to a new worktree',
    async () => {
      await renameByCase()

      const target = await handOffToNewWorktree({ temporaryRoot, repository })

      const names = await fs.readdir(target)
      expect(names).toContain('OLD.txt')
      expect(names).toContain('Src')
      expect(names).not.toContain('old.txt')
      expect(names).not.toContain('src')
      await expect(fs.readFile(path.join(target, 'OLD.txt'), 'utf8')).resolves.toBe(
        await fs.readFile(path.join(repository, 'OLD.txt'), 'utf8'),
      )
      await expect(statusOf(target)).resolves.toBe(await statusOf(repository))
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'gives the old names back when the handoff is rolled back',
    async () => {
      const target = path.join(temporaryRoot, 'existing')
      await git(repository, ['worktree', 'add', '-b', 'existing', target, 'HEAD'])
      await renameByCase()
      const capture = (workingPath: string, workspaceId: string) =>
        captureWorkspaceHandoffSeed({ projectPath: repository, workingPath, workspaceId })
      const source = await capture(repository, 'case-source')
      const before = await capture(target, 'case-target')
      await applyWorkspaceHandoffSeed({ projectPath: repository, workingPath: target, ...source })
      expect(await fs.readdir(target)).toContain('OLD.txt')

      await restoreWorkspaceHandoffSeed({
        projectPath: repository,
        workingPath: target,
        sourceHead: source.sourceHead,
        appliedSnapshotRef: source.snapshotRef,
        targetSnapshotRef: before.snapshotRef,
      })

      const names = await fs.readdir(target)
      expect(names).toContain('old.txt')
      expect(names).toContain('src')
      expect(names).not.toContain('OLD.txt')
      await expect(statusOf(target)).resolves.toBe('')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // The second patch is refused (the target holds an untracked file under a name it adds), so
  // the deletions made first are put back.
  it(
    'leaves the target as it was when the rest of the patch is refused',
    async () => {
      const target = path.join(temporaryRoot, 'existing')
      await git(repository, ['worktree', 'add', '-b', 'existing', target, 'HEAD'])
      await renameByCase()
      await fs.writeFile(path.join(repository, 'new.txt'), 'new\n')
      const source = await captureWorkspaceHandoffSeed({
        projectPath: repository,
        workingPath: repository,
        workspaceId: 'case-source',
      })
      await fs.writeFile(path.join(target, 'new.txt'), 'in the way\n')

      await expect(
        applyWorktreeDelta({
          projectPath: repository,
          workingPath: target,
          from: source.sourceHead,
          to: source.snapshotRef,
          operation: 'Workspace handoff worktree patch',
        }),
      ).rejects.toThrow('new.txt: already exists in working directory')

      const names = await fs.readdir(target)
      expect(names).toContain('old.txt')
      expect(names).toContain('src')
      await expect(statusOf(target)).resolves.toBe('?? new.txt')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
