import fs from 'node:fs/promises'
import path from 'node:path'
import { expect } from 'vitest'
import { restoreWorkspaceHandoffSeed } from '../git/workspace-handoff-restore'
import {
  applyWorkspaceHandoffSeed,
  captureWorkspaceHandoffSeed,
} from '../git/workspace-handoff-snapshot'
import { createHandoffRepository, git } from './workspace-handoff-git.test-support'
import { recordIn } from './workspace-handoff-interrupted-apply.test-support'
import { commitThreeKinds, kinds } from './workspace-handoff-hidden-kinds.test-support'

/*
 * A source and a target that read a file's kind differently, each by a setting of its own
 * worktree: `core.symlinks` off in one, or `core.fileMode` off in one. A checkout with the
 * setting off knows a link, or an executable file, only where its index says so.
 */

/**
 * A repository and another checkout of it, `target`, whose worktrees can each have settings of
 * their own. `tool.sh` and `plain.txt` are plain files and `current` is a link to `old.txt`.
 */
export async function twoCheckouts() {
  const { temporaryRoot, repository } = await createHandoffRepository()
  await commitThreeKinds(repository)
  await git(repository, ['config', 'extensions.worktreeConfig', 'true'])
  const target = path.join(temporaryRoot, 'existing')
  await git(repository, ['worktree', 'add', '-b', 'existing', target, 'HEAD'])

  function capture(workingPath: string, workspaceId: string, incoming?: string) {
    return captureWorkspaceHandoffSeed({
      projectPath: repository,
      workingPath,
      workspaceId,
      ...(incoming === undefined ? {} : { incoming }),
    })
  }

  return {
    temporaryRoot,
    repository,
    target,
    capture,

    /** Hands off into the target and back out of it, and answers what it held in between. */
    async handOffAndRollBack() {
      const before = await kinds(target)
      const source = await capture(repository, 'kinds-source')
      const own = await capture(target, 'kinds-target', source.snapshotRef)
      await applyWorkspaceHandoffSeed({ projectPath: repository, workingPath: target, ...source })
      const applied = await kinds(target)
      await restoreWorkspaceHandoffSeed({
        projectPath: repository,
        workingPath: target,
        sourceHead: source.sourceHead,
        appliedSnapshotRef: source.snapshotRef,
        targetSnapshotRef: own.snapshotRef,
      })
      expect(await kinds(target)).toEqual(before)
      return applied
    },

    /** The refusal of a handoff into the target, which then holds what it held. */
    async refusalThatWritesNothing() {
      const before = await kinds(target)
      const source = await capture(repository, 'kinds-source')
      const refusal = await applyWorkspaceHandoffSeed({
        projectPath: repository,
        workingPath: target,
        ...source,
      }).then(
        () => 'applied',
        (error: unknown) => (error instanceof Error ? error.message : String(error)),
      )
      expect(await kinds(target)).toEqual(before)
      await expect(recordIn(target)).resolves.toBe('')
      return refusal
    },
  }
}

/** Turns a setting off for one worktree alone, and checks its three files out again under it. */
export async function turnOff(setting: string, checkout: string) {
  await git(checkout, ['config', '--worktree', setting, 'false'])
  for (const name of ['current', 'tool.sh', 'plain.txt']) await fs.rm(path.join(checkout, name))
  await git(checkout, ['checkout', '--', '.'])
}

export async function makeLink(checkout: string, name: string, to: string) {
  await fs.rm(path.join(checkout, name), { force: true })
  await fs.symlink(to, path.join(checkout, name))
}

/** Tells Git not to look at a file of the checkout. */
export function mark(checkout: string, name: string) {
  return git(checkout, ['update-index', '--assume-unchanged', name])
}
