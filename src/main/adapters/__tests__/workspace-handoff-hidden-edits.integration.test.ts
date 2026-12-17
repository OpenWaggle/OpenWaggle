import { workspaceFolderName } from '../git/workspace-handoff-submodule-refusal'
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
  everythingIn,
  git,
  handOffToNewWorktree,
  REAL_GIT_TEST_TIMEOUT_MS,
  statusOf,
} from './workspace-handoff-git.test-support'

const COMMITTED = 'shared\n'
const MINE = 'my own setting\r\nsecond line\n'

/*
 * A file a person edited and marked assume-unchanged or skip-worktree reads as unchanged. Since a
 * capture reads files as the index has them, the handoff took the flag and left the edit behind
 * in the source without a word: the target had the committed file under the same flag.
 */
describe('a Workspace handoff of an edit Git is told not to look at', () => {
  let temporaryRoot = ''
  let repository = ''
  let target = ''
  const at = (...names: string[]) => path.join(repository, ...names)
  const inTarget = (...names: string[]) => path.join(target, ...names)
  /** A file's mark as `git ls-files -v` prints it: h assume-unchanged, S skip-worktree. */
  const mark = (checkout: string, name: string) => git(checkout, ['ls-files', '-v', name])
  const bytes = (file: string) => fs.readFile(file)

  /** `local.txt` and `sparse.txt` are committed; `* text=auto` stores a text file with LF. */
  beforeEach(async () => {
    ;({ temporaryRoot, repository } = await createHandoffRepository())
    target = path.join(temporaryRoot, 'existing')
    await fs.writeFile(at('.gitattributes'), '* text=auto\n')
    await fs.writeFile(at('local.txt'), COMMITTED)
    await fs.writeFile(at('sparse.txt'), COMMITTED)
    await git(repository, ['add', '.'])
    await git(repository, ['commit', '-m', 'two more files'])
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  /** Edits a file of `checkout` and tells Git not to look at it. */
  async function hide(checkout: string, name: string, flag: string, content = MINE) {
    await fs.writeFile(path.join(checkout, name), content)
    await git(checkout, ['update-index', flag, name])
    await expect(statusOf(checkout)).resolves.toBe('')
  }

  const existingTarget = () =>
    git(repository, ['worktree', 'add', '-b', 'existing', target, 'HEAD'])
  const capture = (workingPath: string, workspaceId: string) =>
    captureWorkspaceHandoffSeed({ projectPath: repository, workingPath, workspaceId })

  it.each([
    ['assume-unchanged', '--assume-unchanged', 'local.txt', 'h local.txt'],
    ['skip-worktree and on disk', '--skip-worktree', 'sparse.txt', 'S sparse.txt'],
  ])(
    'brings the bytes of an edited file that is %s, and keeps the flag in both checkouts',
    async (_flag, option, name, marked) => {
      await hide(repository, name, option)

      const carried = await handOffToNewWorktree({ temporaryRoot, repository })

      // Byte for byte: the CRLF a checkout under `text=auto` would not write is there.
      await expect(bytes(path.join(carried, name))).resolves.toEqual(Buffer.from(MINE))
      await expect(bytes(at(name))).resolves.toEqual(Buffer.from(MINE))
      await expect(mark(carried, name)).resolves.toBe(marked)
      await expect(mark(repository, name)).resolves.toBe(marked)
      // What Git reads is unchanged in both: the comparison a handoff makes stays as it was.
      await expect(statusOf(carried)).resolves.toBe('')
      await expect(statusOf(repository)).resolves.toBe('')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'brings a hidden edit beside the other changes of the handoff',
    async () => {
      await hide(repository, 'local.txt', '--assume-unchanged')
      await fs.writeFile(at('src', 'e.txt'), 'two\n')
      await fs.writeFile(at('new.txt'), 'new\n')

      const carried = await handOffToNewWorktree({ temporaryRoot, repository })

      await expect(bytes(path.join(carried, 'local.txt'))).resolves.toEqual(Buffer.from(MINE))
      await expect(statusOf(carried)).resolves.toBe(await statusOf(repository))
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // Nothing to bring: the source has no such file on disk. The target keeps its own.
  it(
    'leaves a skip-worktree file that is not on disk in the source as the target has it',
    async () => {
      await git(repository, ['update-index', '--skip-worktree', 'sparse.txt'])
      await fs.rm(at('sparse.txt'))

      const carried = await handOffToNewWorktree({ temporaryRoot, repository })

      await expect(fs.readFile(path.join(carried, 'sparse.txt'), 'utf8')).resolves.toBe(COMMITTED)
      await expect(mark(carried, 'sparse.txt')).resolves.toBe('S sparse.txt')
      await expect(fs.access(at('sparse.txt'))).rejects.toThrow()
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'puts the committed file back when the handoff is rolled back',
    async () => {
      await existingTarget()
      await hide(repository, 'local.txt', '--assume-unchanged')
      const source = await capture(repository, 'hidden-source')
      const before = await capture(target, 'hidden-target')
      const untouched = await everythingIn(target)
      await applyWorkspaceHandoffSeed({ projectPath: repository, workingPath: target, ...source })
      await expect(bytes(inTarget('local.txt'))).resolves.toEqual(Buffer.from(MINE))

      await restoreWorkspaceHandoffSeed({
        projectPath: repository,
        workingPath: target,
        sourceHead: source.sourceHead,
        appliedSnapshotRef: source.snapshotRef,
        targetSnapshotRef: before.snapshotRef,
      })

      await expect(fs.readFile(inTarget('local.txt'), 'utf8')).resolves.toBe(COMMITTED)
      await expect(mark(target, 'local.txt')).resolves.toBe('H local.txt')
      await expect(everythingIn(target)).resolves.toEqual(untouched)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // The mismatch is an ignore rule added after the capture, as in the refused-apply cases.
  it(
    'puts the committed file back when the apply is refused after it wrote the edit',
    async () => {
      await existingTarget()
      await hide(repository, 'local.txt', '--assume-unchanged')
      await fs.writeFile(at('private.txt'), 'private\n')
      const source = await capture(repository, 'hidden-source')
      await fs.writeFile(at('.git', 'info', 'exclude'), 'private.txt\n')
      const untouched = await everythingIn(target)

      await expect(
        applyWorkspaceHandoffSeed({ projectPath: repository, workingPath: target, ...source }),
      ).rejects.toThrow('Target Workspace did not match the handoff snapshot after apply.')

      await expect(fs.readFile(inTarget('local.txt'), 'utf8')).resolves.toBe(COMMITTED)
      await expect(everythingIn(target)).resolves.toEqual(untouched)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // The target reads clean, and writing the source's bytes would discard an edit nobody sees.
  it(
    'refuses, before it writes, a target with a hidden edit of its own in the same file',
    async () => {
      await existingTarget()
      await hide(repository, 'local.txt', '--assume-unchanged')
      await fs.writeFile(at('src', 'e.txt'), 'two\n')
      await hide(target, 'local.txt', '--assume-unchanged', 'the target’s own\n')
      const source = await capture(repository, 'hidden-source')
      const untouched = await everythingIn(target)

      await expect(
        applyWorkspaceHandoffSeed({ projectPath: repository, workingPath: target, ...source }),
      ).rejects.toThrow(
        `File local.txt has changes in the target Workspace (${await workspaceFolderName(target)}) that Git is told not to look at (assume-unchanged or skip-worktree), and the handoff brings other changes to it. Commit or discard the ones there first.`,
      )

      await expect(fs.readFile(inTarget('local.txt'), 'utf8')).resolves.toBe('the target’s own\n')
      await expect(everythingIn(target)).resolves.toEqual(untouched)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'refuses, before it writes, a target that has no file where the handoff brings a hidden edit',
    async () => {
      await existingTarget()
      await hide(repository, 'sparse.txt', '--skip-worktree')
      await git(target, ['update-index', '--skip-worktree', 'sparse.txt'])
      await fs.rm(inTarget('sparse.txt'))
      const source = await capture(repository, 'hidden-source')
      const untouched = await everythingIn(target)

      await expect(
        applyWorkspaceHandoffSeed({ projectPath: repository, workingPath: target, ...source }),
      ).rejects.toThrow(
        `File sparse.txt is not on disk in the target Workspace (${await workspaceFolderName(target)}), and the handoff brings changes to it that Git is told not to look at (assume-unchanged or skip-worktree). Check the file out there first.`,
      )

      await expect(everythingIn(target)).resolves.toEqual(untouched)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // Both checkouts hold the same local setting. The undo and the rollback take back what the
  // handoff wrote, and this file it did not write.
  it(
    'keeps a hidden edit the target already had, the same as the source’s, through a refusal and a rollback',
    async () => {
      await existingTarget()
      await hide(repository, 'local.txt', '--assume-unchanged')
      await hide(target, 'local.txt', '--assume-unchanged')
      await fs.writeFile(at('private.txt'), 'private\n')
      const refused = await capture(repository, 'hidden-refused')
      await fs.writeFile(at('.git', 'info', 'exclude'), 'private.txt\n')

      await expect(
        applyWorkspaceHandoffSeed({ projectPath: repository, workingPath: target, ...refused }),
      ).rejects.toThrow('Target Workspace did not match the handoff snapshot after apply.')
      await expect(bytes(inTarget('local.txt'))).resolves.toEqual(Buffer.from(MINE))

      await fs.rm(at('.git', 'info', 'exclude'))
      const source = await capture(repository, 'hidden-source')
      const before = await capture(target, 'hidden-target')
      await applyWorkspaceHandoffSeed({ projectPath: repository, workingPath: target, ...source })
      await restoreWorkspaceHandoffSeed({
        projectPath: repository,
        workingPath: target,
        sourceHead: source.sourceHead,
        appliedSnapshotRef: source.snapshotRef,
        targetSnapshotRef: before.snapshotRef,
      })

      await expect(bytes(inTarget('local.txt'))).resolves.toEqual(Buffer.from(MINE))
      await expect(mark(target, 'local.txt')).resolves.toBe('h local.txt')
      await expect(fs.access(inTarget('private.txt'))).rejects.toThrow()
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
