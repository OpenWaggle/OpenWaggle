import fs from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect } from 'vitest'
import { runGit } from '../git/run-git'
import { removeGitWorktree } from '../git/worktree'
import {
  createHandoffRepository,
  git,
  gitAsTester,
  TEST_IDENTITY,
} from './workspace-handoff-git.test-support'
import {
  exists,
  expectKept,
  FROM_A_FOLDER,
  gitDirOf,
  originRepository,
  type RemovalFixture,
  submodulesViaNetwork,
} from './worktree-submodule-removal.test-support'

/*
 * A worktree whose submodule A was cloned from an origin the test then changes, for the rows on
 * which commits of a submodule's repository came from its remote (ADR 0060).
 */

export const UNPUSHED =
  "Submodule A has commits that are not on its remote's branches, some possibly only in its reflog. Push the ones you want to keep, or force-remove to discard them."

const SECONDS_PER_DAY = 86_400
const MILLISECONDS_PER_SECOND = 1000

/** Commits an edit of `lib.txt` in `folder` as the tester. */
export async function commitIn(folder: string, content: string) {
  await fs.writeFile(path.join(folder, 'lib.txt'), content)
  await gitAsTester(folder, ['commit', '--quiet', '--all', '-m', content.trim()])
}

/** Runs Git as the tester, with commits and reflog entries dated `daysAgo` days back. */
export async function gitDaysAgo(cwd: string, daysAgo: number, args: string[]) {
  const seconds = Math.floor(Date.now() / MILLISECONDS_PER_SECOND) - daysAgo * SECONDS_PER_DAY
  const when = `${seconds} +0000`
  const result = await runGit(cwd, [...TEST_IDENTITY, ...args], {
    env: { GIT_COMMITTER_DATE: when, GIT_AUTHOR_DATE: when },
  })
  if (result.code !== 0) throw new Error(result.stderr)
  return result.stdout.trim()
}

export interface WorktreeWithAInput {
  /** Commits made on the origin before the submodule is added at its tip. */
  readonly before?: readonly string[]
  /** Commits made on the origin after that, so A is pinned below its branch's tip. */
  readonly after?: readonly string[]
  /** `submodule.A.shallow = true` in `.gitmodules`. */
  readonly shallow?: boolean
  /** `git submodule update --init --depth 1`. */
  readonly depthOne?: boolean
  /** The ref storage of A's repository (`init.defaultRefFormat`). */
  readonly refFormat?: 'files' | 'reftable'
  /** Runs on the origin after the submodule is added and before the worktree checks it out. */
  readonly prepare?: (origin: string) => Promise<unknown>
}

/**
 * A project with submodule A from an origin (by a `file://` URL, so a fetch can be shallow),
 * committed, and a worktree of it on branch `other` with A checked out.
 */
export async function worktreeWithA(input: WorktreeWithAInput = {}) {
  const { temporaryRoot, repository } = await createHandoffRepository()
  const origin = await originRepository(temporaryRoot, 'A')
  for (const content of input.before ?? []) await commitIn(origin, content)
  const url = pathToFileURL(origin).href
  await git(repository, [...FROM_A_FOLDER, 'submodule', 'add', '--quiet', url, 'A'])
  if (input.shallow) {
    await git(repository, ['config', '-f', '.gitmodules', 'submodule.A.shallow', 'true'])
    await git(repository, ['add', '.gitmodules'])
  }
  await git(repository, ['commit', '--quiet', '-m', 'add A'])
  for (const content of input.after ?? []) await commitIn(origin, content)
  await git(origin, ['config', 'uploadpack.allowReachableSHA1InWant', 'true'])
  await input.prepare?.(origin)
  const worktree = path.join(temporaryRoot, 'worktree')
  await git(repository, ['worktree', 'add', '--quiet', '-b', 'other', worktree, 'HEAD'])
  const format = ['-c', `init.defaultRefFormat=${input.refFormat ?? 'files'}`]
  const depth = input.depthOne ? ['--depth', '1'] : []
  await git(worktree, [
    ...[...FROM_A_FOLDER, ...format, 'submodule', 'update', '--quiet', '--init', ...depth],
  ])
  await submodulesViaNetwork(worktree, temporaryRoot)
  const fixture: RemovalFixture = { temporaryRoot, repository, worktree }
  return { fixture, origin, submodule: path.join(worktree, 'A') }
}

/** Remove deletes the worktree. */
export async function expectRemoved(made: RemovalFixture) {
  const result = await removeGitWorktree(made.repository, { path: made.worktree })
  expect(result, result.message).toMatchObject({ ok: true })
  await expect(exists(made.worktree)).resolves.toBe(false)
}

/** The commits no remote-tracking branch reaches, reflogs included: the quick look's answer. */
export const unreached = (submodule: string) =>
  git(submodule, ['rev-list', '--all', '--reflog', '--not', '--remotes'])

/** Commits X on A's `main`, which no remote has, and returns it. */
export async function commitX(submodule: string) {
  await git(submodule, ['switch', '--quiet', 'main'])
  await commitIn(submodule, 'my work X\n')
  return git(submodule, ['rev-parse', 'HEAD'])
}

/** Removal keeps the worktree, and X is still in A's repository afterwards. */
export async function expectXKept(fixture: RemovalFixture, submodule: string, x: string) {
  await expectKept(fixture, UNPUSHED, [path.join(await gitDirOf(submodule), 'HEAD')])
  await expect(git(submodule, ['cat-file', '-t', x])).resolves.toBe('commit')
}

/** Where a spelling's fetch runs from, and the folder the test may make links in. */
export interface Place {
  readonly submodule: string
  readonly root: string
}

/** Has A's repository ignore `pattern`, so a folder made in A leaves its status clean. */
export async function ignoreInA(submodule: string, pattern: string) {
  const info = path.join(await gitDirOf(submodule), 'info')
  await fs.mkdir(info, { recursive: true })
  await fs.appendFile(path.join(info, 'exclude'), `${pattern}\n`)
}
