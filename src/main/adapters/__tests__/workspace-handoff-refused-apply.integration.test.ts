import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  applyWorkspaceHandoffSeed,
  captureWorkspaceHandoffSeed,
} from '../git/workspace-handoff-snapshot'
import { restoreWorkspaceHandoffSeed } from '../git/workspace-handoff-restore'
import { createGitWorktree } from '../git/worktree'
import {
  createHandoffRepository,
  git,
  REAL_GIT_TEST_TIMEOUT_MS,
} from './workspace-handoff-git.test-support'

const MISMATCH = 'Target Workspace did not match the handoff snapshot after apply.'
const NOT_PUT_BACK = 'The target Workspace could not be put back as it was before the apply'

/*
 * A refused handoff left its target half applied: a new worktree every later send refused as
 * dirty, an existing checkout the rollback could not restore. The target is now put back first.
 */
describe('a Workspace handoff refused after its patches reached the target', () => {
  let temporaryRoot = ''
  let repository = ''
  const at = (...names: string[]) => path.join(repository, ...names)
  /** Ignore rules of the repository and its worktrees that no commit holds. */
  const localIgnoreRules = () => at('.git', 'info', 'exclude')

  beforeEach(async () => {
    ;({ temporaryRoot, repository } = await createHandoffRepository())
    await fs.writeFile(localIgnoreRules(), '*.log\n')
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  /** An edit and a new file, which {@link ignoreTheNewFile} turns into a refused handoff. */
  async function editSourceAndAddAFile() {
    await fs.writeFile(at('src', 'e.txt'), 'two\n')
    await fs.writeFile(at('private.txt'), 'private\n')
  }

  /**
   * An ignore rule added after the capture: the check after apply then reads the target without
   * the new file, so it refuses the handoff. The mismatch these cases use, with no submodule.
   */
  async function ignoreTheNewFile() {
    await fs.writeFile(localIgnoreRules(), '*.log\nprivate.txt\n')
  }

  /** A worktree of the repository at its HEAD, as a person's other checkout. */
  async function existingCheckout() {
    const target = path.join(temporaryRoot, 'existing')
    await git(repository, ['worktree', 'add', '-b', 'existing', target, 'HEAD'])
    return target
  }

  function capture(workingPath: string, workspaceId: string) {
    return captureWorkspaceHandoffSeed({ projectPath: repository, workingPath, workspaceId })
  }

  /** The message a handoff's apply is refused with. */
  async function refusalOf(apply: () => Promise<void>) {
    return apply().then(
      () => 'applied',
      (error: unknown) => (error instanceof Error ? error.message : String(error)),
    )
  }

  const statusWithIgnored = (workingPath: string) =>
    git(workingPath, ['status', '--porcelain', '--ignored'])

  it(
    'leaves a new worktree clean at its HEAD, so the next send applies again',
    async () => {
      await editSourceAndAddAFile()
      const seed = await capture(repository, 'refused-new')
      await ignoreTheNewFile()
      const target = path.join(temporaryRoot, 'target')
      const created = await createGitWorktree(repository, {
        path: target,
        branch: 'ow/session-refused-new',
        baseRef: seed.sourceHead,
      })
      expect(created.ok).toBe(true)
      const apply = () =>
        applyWorkspaceHandoffSeed({
          projectPath: repository,
          workingPath: target,
          sourceHead: seed.sourceHead,
          snapshotRef: seed.snapshotRef,
        })

      await expect(refusalOf(apply)).resolves.toBe(MISMATCH)
      await expect(statusWithIgnored(target)).resolves.toBe('')
      await expect(fs.readFile(path.join(target, 'src', 'e.txt'), 'utf8')).resolves.toBe('one\n')

      // The retry was refused as "Target Workspace became dirty before the handoff state was applied."
      await expect(refusalOf(apply)).resolves.toBe(MISMATCH)
      await expect(statusWithIgnored(target)).resolves.toBe('')

      // With the cause of the refusal gone, the same retry carries the work.
      await fs.writeFile(localIgnoreRules(), '*.log\n')
      await expect(refusalOf(apply)).resolves.toBe('applied')
      await expect(git(target, ['status', '--porcelain'])).resolves.toBe(
        await git(repository, ['status', '--porcelain']),
      )
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'puts an existing checkout back as it was, so the rollback has nothing left to restore',
    async () => {
      const target = await existingCheckout()
      await fs.writeFile(path.join(target, 'debug.log'), 'mine\n')
      await editSourceAndAddAFile()
      const source = await capture(repository, 'refused-existing-source')
      const targetBefore = await capture(target, 'refused-existing-target')
      await ignoreTheNewFile()

      const refusal = await refusalOf(() =>
        applyWorkspaceHandoffSeed({
          projectPath: repository,
          workingPath: target,
          sourceHead: source.sourceHead,
          snapshotRef: source.snapshotRef,
        }),
      )

      expect(refusal).toBe(MISMATCH)
      // It ended in "Target Workspace changed after handoff apply; rollback preserved user edits."
      await expect(
        restoreWorkspaceHandoffSeed({
          projectPath: repository,
          workingPath: target,
          sourceHead: source.sourceHead,
          appliedSnapshotRef: source.snapshotRef,
          targetSnapshotRef: targetBefore.snapshotRef,
        }),
      ).resolves.toBeUndefined()
      await expect(statusWithIgnored(target)).resolves.toBe('!! debug.log')
      await expect(fs.readFile(path.join(target, 'debug.log'), 'utf8')).resolves.toBe('mine\n')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  /*
   * A clean filter whose output changed since the capture: the check after apply reads n.sec
   * with the new ending, and so does the undo, which finds no file holding what the handoff wrote
   * and leaves all.
   */
  it(
    'takes nothing back when a file no longer reads as what the handoff wrote',
    async () => {
      const ending = path.join(temporaryRoot, 'ending')
      await fs.writeFile(at('.git', 'info', 'attributes'), '*.sec filter=ending\n')
      await git(repository, ['config', 'filter.ending.clean', `cat - '${ending}'`])
      await fs.writeFile(ending, 'one\n')
      await fs.writeFile(at('src', 'e.txt'), 'two\n')
      await fs.writeFile(at('n.sec'), 'a\n')
      const seed = await capture(repository, 'refused-changed-since')
      await fs.writeFile(ending, 'another\n')
      const target = await existingCheckout()

      const refusal = await refusalOf(() =>
        applyWorkspaceHandoffSeed({
          projectPath: repository,
          workingPath: target,
          sourceHead: seed.sourceHead,
          snapshotRef: seed.snapshotRef,
        }),
      )

      expect(refusal).toContain(MISMATCH)
      expect(refusal).toContain(`${NOT_PUT_BACK}: Applying Workspace handoff worktree undo patch`)
      await expect(fs.readFile(path.join(target, 'n.sec'), 'utf8')).resolves.toBe('a\n')
      await expect(fs.readFile(path.join(target, 'src', 'e.txt'), 'utf8')).resolves.toBe('two\n')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  /*
   * Git stops halfway through writing: src/e.txt is removed to be written again, a.txt and
   * deep/b.txt are written, then notes cannot replace a folder. Git's reverse apply refused all
   * of it, and the target kept the two files and lost the third.
   */
  it(
    'puts back, path by path, what a half-written apply left',
    async () => {
      const target = await existingCheckout()
      await fs.mkdir(path.join(target, 'notes'))
      await fs.writeFile(path.join(target, 'notes', 'keep.log'), 'mine\n')
      await fs.writeFile(at('src', 'e.txt'), 'two\n')
      await git(repository, ['add', 'src/e.txt'])
      await fs.writeFile(at('a.txt'), 'a\n')
      await fs.mkdir(at('deep'))
      await fs.writeFile(at('deep', 'b.txt'), 'b\n')
      await fs.writeFile(at('notes'), 'a file where the target has a folder\n')
      const source = await capture(repository, 'refused-half-written')
      const apply = () =>
        applyWorkspaceHandoffSeed({
          projectPath: repository,
          workingPath: target,
          sourceHead: source.sourceHead,
          snapshotRef: source.snapshotRef,
        })

      const refusal = await refusalOf(apply)

      expect(refusal).toContain('Applying Workspace handoff worktree patch failed')
      expect(refusal).not.toContain(NOT_PUT_BACK)
      await expect(statusWithIgnored(target)).resolves.toBe('!! notes/')
      await expect(fs.readFile(path.join(target, 'notes', 'keep.log'), 'utf8')).resolves.toBe(
        'mine\n',
      )
      await expect(fs.access(path.join(target, 'deep'))).rejects.toThrow()
      await expect(fs.readFile(path.join(target, 'src', 'e.txt'), 'utf8')).resolves.toBe('one\n')

      // With the folder out of the way, the same handoff now applies.
      await fs.rm(path.join(target, 'notes'), { recursive: true })
      await expect(refusalOf(apply)).resolves.toBe('applied')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // Someone wrote a.txt after the apply stopped: it is theirs now, and it alone stays.
  it(
    'leaves a path that no longer holds what the half-written apply wrote, and says so',
    async () => {
      const target = await existingCheckout()
      await fs.mkdir(path.join(target, 'notes'))
      await fs.writeFile(path.join(target, 'notes', 'keep.log'), 'mine\n')
      await fs.writeFile(at('a.txt'), 'a\n')
      await fs.mkdir(at('deep'))
      await fs.writeFile(at('deep', 'b.txt'), 'b\n')
      await fs.writeFile(at('notes'), 'a file where the target has a folder\n')
      const source = await capture(repository, 'refused-half-written-changed')
      // Stands in for the person, who cannot write between the apply and its undo in a test: a
      // filter that puts other bytes on disk for a.txt than the handoff holds for it.
      await fs.writeFile(at('.git', 'info', 'attributes'), 'a.txt filter=theirs\n')
      await git(repository, ['config', 'filter.theirs.clean', 'cat'])
      await git(repository, ['config', 'filter.theirs.smudge', 'cat >/dev/null; echo theirs'])
      const theirs = path.join(target, 'a.txt')

      const refusal = await refusalOf(() =>
        applyWorkspaceHandoffSeed({
          projectPath: repository,
          workingPath: target,
          sourceHead: source.sourceHead,
          snapshotRef: source.snapshotRef,
        }),
      )

      expect(refusal).toContain('Applying Workspace handoff worktree patch failed')
      expect(refusal).toContain(`${NOT_PUT_BACK}: its files still differ from the ones it had.`)
      await expect(fs.readFile(theirs, 'utf8')).resolves.toBe('theirs\n')
      await expect(fs.access(path.join(target, 'deep'))).rejects.toThrow()
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
