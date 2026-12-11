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

/*
 * What a person told Git about single files is in the index and in no tree, so a handoff lost it:
 * a file named with `git add -N` arrived untracked, and a file marked assume-unchanged or
 * skip-worktree arrived unmarked.
 */
describe('the index flags of a Workspace handoff', () => {
  let temporaryRoot = ''
  let repository = ''
  const at = (...names: string[]) => path.join(repository, ...names)
  /** Each file's mark as `git ls-files -v` prints it: h assume-unchanged, S skip-worktree. */
  const marks = (checkout: string) => git(checkout, ['ls-files', '-v'])

  beforeEach(async () => {
    ;({ temporaryRoot, repository } = await createHandoffRepository())
    await fs.writeFile(at('local.txt'), 'shared\n')
    await fs.writeFile(at('sparse.txt'), 'not on this disk\n')
    await git(repository, ['add', '.'])
    await git(repository, ['commit', '-m', 'two more files'])
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  /**
   * A new file named with `git add -N`, a file with a local edit Git is told not to look at, and
   * a file Git is told not to keep on disk.
   */
  async function flagTheSource() {
    await fs.writeFile(at('draft.txt'), 'draft\n')
    await git(repository, ['add', '--intent-to-add', 'draft.txt'])
    await fs.writeFile(at('local.txt'), 'my own setting\n')
    await git(repository, ['update-index', '--assume-unchanged', 'local.txt'])
    await git(repository, ['update-index', '--skip-worktree', 'sparse.txt'])
    await fs.rm(at('sparse.txt'))
    await expect(statusOf(repository)).resolves.toBe('A draft.txt')
  }

  const FLAGGED = 'H draft.txt\nh local.txt\nH old.txt\nS sparse.txt\nH src/e.txt'
  const UNFLAGGED = 'H local.txt\nH old.txt\nH sparse.txt\nH src/e.txt'

  it(
    'sets intent-to-add, assume-unchanged and skip-worktree in the target as the source has them',
    async () => {
      await flagTheSource()

      const target = await handOffToNewWorktree({ temporaryRoot, repository })

      await expect(marks(target)).resolves.toBe(FLAGGED)
      await expect(statusOf(target)).resolves.toBe('A draft.txt')
      await expect(git(target, ['diff', '--name-only'])).resolves.toBe('draft.txt')
      // The edit Git was told not to look at comes along; the file Git was told not to keep
      // stays as the target's checkout has it.
      await expect(fs.readFile(path.join(target, 'local.txt'), 'utf8')).resolves.toBe(
        'my own setting\n',
      )
      await expect(fs.readFile(path.join(target, 'sparse.txt'), 'utf8')).resolves.toBe(
        'not on this disk\n',
      )
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'takes the flags back when the handoff is rolled back',
    async () => {
      const target = path.join(temporaryRoot, 'existing')
      await git(repository, ['worktree', 'add', '-b', 'existing', target, 'HEAD'])
      await flagTheSource()
      const capture = (workingPath: string, workspaceId: string) =>
        captureWorkspaceHandoffSeed({ projectPath: repository, workingPath, workspaceId })
      const source = await capture(repository, 'flags-source')
      const before = await capture(target, 'flags-target')
      await applyWorkspaceHandoffSeed({ projectPath: repository, workingPath: target, ...source })
      await expect(marks(target)).resolves.toBe(FLAGGED)

      await restoreWorkspaceHandoffSeed({
        projectPath: repository,
        workingPath: target,
        sourceHead: source.sourceHead,
        appliedSnapshotRef: source.snapshotRef,
        targetSnapshotRef: before.snapshotRef,
      })

      await expect(marks(target)).resolves.toBe(UNFLAGGED)
      await expect(statusOf(target)).resolves.toBe('')
      await expect(fs.access(path.join(target, 'draft.txt'))).rejects.toThrow()
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // The mismatch is an ignore rule added after the capture, as in the refused-apply cases.
  it(
    'takes the flags back when the apply is refused after it set them',
    async () => {
      const target = path.join(temporaryRoot, 'existing')
      await git(repository, ['worktree', 'add', '-b', 'existing', target, 'HEAD'])
      await flagTheSource()
      await fs.writeFile(at('private.txt'), 'private\n')
      const source = await captureWorkspaceHandoffSeed({
        projectPath: repository,
        workingPath: repository,
        workspaceId: 'flags-source',
      })
      await fs.writeFile(at('.git', 'info', 'exclude'), 'private.txt\n')

      await expect(
        applyWorkspaceHandoffSeed({ projectPath: repository, workingPath: target, ...source }),
      ).rejects.toThrow('Target Workspace did not match the handoff snapshot after apply.')

      await expect(marks(target)).resolves.toBe(UNFLAGGED)
      await expect(git(target, ['status', '--porcelain', '--ignored'])).resolves.toBe('')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
