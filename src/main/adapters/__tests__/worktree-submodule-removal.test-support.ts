import fs from 'node:fs/promises'
import path from 'node:path'
import { expect } from 'vitest'
import { pruneSessionWorktree } from '../../services/git/session-worktree-prune'
import { removeGitWorktree, validateGitWorktreeRemoval } from '../git/worktree'
import { submoduleRemovalRefusal } from '../git/worktree-submodules'
import {
  addSubmodule,
  createHandoffRepository,
  git,
  gitAsTester,
} from './workspace-handoff-git.test-support'

/** Lets the test's own setup clone a submodule from a folder. */
export const FROM_A_FOLDER = ['-c', 'protocol.file.allow=always']
export const LOCK_ONLY = { force: true, lockOnly: true }

export interface RemovalFixture {
  readonly temporaryRoot: string
  readonly repository: string
  /** A worktree of `repository` on branch `other`, its submodules checked out. */
  readonly worktree: string
}

/** A project with submodules `names`, each holding `lib.txt`, and a worktree with them checked out. */
export async function worktreeWithSubmodules(...names: string[]) {
  const { temporaryRoot, repository } = await createHandoffRepository()
  for (const name of names) await addSubmodule({ temporaryRoot, repository }, name)
  const worktree = path.join(temporaryRoot, 'worktree')
  await git(repository, ['worktree', 'add', '-b', 'other', worktree, 'HEAD'])
  await git(worktree, [...FROM_A_FOLDER, 'submodule', 'update', '--init', '--recursive'])
  const fixture: RemovalFixture = { temporaryRoot, repository, worktree }
  return fixture
}

/** A repository at `<temporaryRoot>/<name>-origin` with `lib.txt` committed, to clone from. */
export async function originRepository(temporaryRoot: string, name: string) {
  const created = path.join(temporaryRoot, `${name}-origin`)
  await git(temporaryRoot, ['init', '-b', 'main', created])
  await fs.writeFile(path.join(created, 'lib.txt'), 'one\n')
  await git(created, ['add', '.'])
  await gitAsTester(created, ['commit', '-m', 'one'])
  return created
}

/** Whether anything is at `target`, a dangling link included. */
export const exists = (target: string) =>
  fs.lstat(target).then(
    () => true,
    () => false,
  )

export const gitDirOf = (checkout: string) => git(checkout, ['rev-parse', '--absolute-git-dir'])

export function prune(fixture: RemovalFixture) {
  return pruneSessionWorktree(
    {
      sessionId: 'session-1',
      projectPath: fixture.repository,
      worktreePath: fixture.worktree,
      reason: 'delete',
    },
    {
      listWorktreeRefs: () =>
        Promise.resolve([{ sessionId: 'session-1', worktreePath: fixture.worktree }]),
      clearWorktree: () => Promise.resolve(),
    },
  )
}

/**
 * Remove and a lock-only force, the checks before them, Settings > Worktrees and the prune of a
 * Session's worktree all keep it, naming `sentence`, and every path in `held` is still there.
 */
export async function expectKept(fixture: RemovalFixture, sentence: string, held: string[]) {
  const { repository, worktree } = fixture
  for (const payload of [{}, LOCK_ONLY]) {
    const result = await removeGitWorktree(repository, { path: worktree, ...payload })
    expect(result).toMatchObject({ ok: false, code: 'dirty-worktree' })
    expect(result.message).toContain(sentence)
    const validated = await validateGitWorktreeRemoval(repository, { path: worktree, ...payload })
    expect(validated.message).toContain(sentence)
  }
  await expect(submoduleRemovalRefusal(worktree)).resolves.toContain(sentence)
  await expect(prune(fixture)).resolves.toMatchObject({ status: 'retained' })
  for (const target of [...held, worktree]) await expect(exists(target)).resolves.toBe(true)
}
