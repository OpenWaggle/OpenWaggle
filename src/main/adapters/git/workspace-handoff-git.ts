import { copyFile, mkdtemp, rm, stat, utimes } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { GIT_PATCH_PREFIX_OPTIONS } from '@shared/utils/git-patch-paths'
import { runGit } from './run-git'
import { missingFilterPrograms, missingFilterSentence } from './workspace-handoff-required-filters'

export const ZERO_OBJECT_ID = '0'.repeat(40)
/** The subjects of a snapshot's two commits: the index's, then the files' on top of it. */
export const SNAPSHOT_INDEX_SUBJECT = 'openwaggle-workspace-handoff-index'
export const SNAPSHOT_WORKTREE_SUBJECT = 'openwaggle-workspace-handoff-worktree'

/** Git's default context. With none, `git apply` refuses a hunk inside a file. */
const PATCH_CONTEXT = '--unified=3'

export async function requiredGit(projectPath: string, args: string[], operation: string) {
  const result = await runGit(projectPath, args)
  if (result.code !== 0) {
    throw new Error(`${operation} failed: ${result.stderr.trim() || 'Git returned an error.'}`)
  }
  return result.stdout.trim()
}

async function requiredGitWithEnv(
  projectPath: string,
  args: string[],
  env: Readonly<Record<string, string>>,
  operation: string,
) {
  const result = await runGit(projectPath, args, { env })
  if (result.code !== 0) {
    throw new Error(`${operation} failed: ${result.stderr.trim() || 'Git returned an error.'}`)
  }
  return result.stdout.trim()
}

const MILLISECONDS_PER_SECOND = 1000

/**
 * Who a snapshot's commits name, and when. They sit under refs/openwaggle and reach no branch, and
 * a person with no Git identity (user.useConfigOnly, an empty GIT_AUTHOR_NAME) cannot write a
 * commit as themselves. The dates are written here too, in the one form Git cannot misread, so a
 * date in the environment has no say. They are the time of the capture and no constant: a commit
 * dated long before its parent is the clock skew Git's history walks are not built for.
 */
export function snapshotIdentity(now = Date.now()) {
  const date = `@${Math.floor(now / MILLISECONDS_PER_SECOND)} +0000`
  return {
    GIT_AUTHOR_NAME: 'OpenWaggle',
    GIT_AUTHOR_EMAIL: 'workspace-handoff@openwaggle.invalid',
    GIT_AUTHOR_DATE: date,
    GIT_COMMITTER_NAME: 'OpenWaggle',
    GIT_COMMITTER_EMAIL: 'workspace-handoff@openwaggle.invalid',
    GIT_COMMITTER_DATE: date,
  }
}

/** Commits `tree` on `parents` for a handoff snapshot, and answers the commit. */
export async function snapshotCommit(input: {
  readonly workingPath: string
  readonly tree: string
  readonly parents: readonly string[]
  readonly message: string
  readonly operation: string
}) {
  const committed = await runGit(
    input.workingPath,
    // The message goes in on standard input: one that records many paths passes any argument's
    // length.
    [
      ...['commit-tree', input.tree],
      ...input.parents.flatMap((parent) => ['-p', parent]),
      ...['-F', '-'],
    ],
    { env: snapshotIdentity(), input: `${input.message}\n` },
  )
  if (committed.code !== 0) {
    throw new Error(
      `${input.operation} failed: ${committed.stderr.trim() || 'Git returned an error.'}`,
    )
  }
  return committed.stdout.trim()
}

/**
 * A copy of the checkout's index at `indexFile`, so a command reads the index with what it knows
 * of each file (size, times, the flags a person set) and writes none of it back. Its time is the
 * index's own, cut to the second: Git reads again any file not older than its index.
 */
async function copyIndex(workingPath: string, indexFile: string) {
  const real = await requiredGit(
    workingPath,
    ['rev-parse', '--path-format=absolute', '--git-path', 'index'],
    'Finding the Workspace index',
  )
  // A checkout with nothing staged yet has no index file; Git reads a missing one as empty.
  const written = await stat(real).catch(() => null)
  if (!written) return
  await copyFile(real, indexFile)
  await utimes(indexFile, written.atime, Math.floor(written.mtimeMs / MILLISECONDS_PER_SECOND))
}

/** Reads every file into the index copy, as `git add -A` reads them. */
async function addFiles(workingPath: string, env: Readonly<Record<string, string>>) {
  // No pathspec: -A alone takes the whole tree, and GIT_LITERAL_PATHSPECS makes ":/" a file name.
  const added = await runGit(workingPath, ['add', '-A'], { env })
  if (added.code === 0) return
  const [missing] = await missingFilterPrograms(workingPath, 'clean')
  if (missing) throw new Error(missingFilterSentence(missing, 'this Workspace'))
  throw new Error(
    `Snapshotting Workspace files failed: ${added.stderr.trim() || 'Git returned an error.'}`,
  )
}

/**
 * A checkout's index tree and the tree of its files, read over that index. A capture and every
 * comparison with it read both this way: `git add -A` leaves a path it does not read as its base
 * has it (a staged file an ignore rule matches, a submodule that is not checked out), so over
 * another base the same files gave another tree.
 *
 * Both are read through a copy of the index, which holds what Git knows of each file. A file that
 * has not changed since Git last read it is therefore not read again: its filter does not run, so
 * a checkout whose large files go through a filter hands off without it. And a file a person
 * marked assume-unchanged or skip-worktree is taken as the index has it, as `git status` takes it.
 */
export async function workspaceTrees(workingPath: string) {
  const scratchRoot = await mkdtemp(path.join(tmpdir(), 'openwaggle-handoff-'))
  const env = { GIT_INDEX_FILE: path.join(scratchRoot, 'index') }
  try {
    await copyIndex(workingPath, env.GIT_INDEX_FILE)
    const indexTree = await requiredGitWithEnv(
      workingPath,
      ['write-tree'],
      env,
      'Writing Workspace index snapshot',
    )
    await addFiles(workingPath, env)
    const worktreeTree = await requiredGitWithEnv(
      workingPath,
      ['write-tree'],
      env,
      'Writing Workspace snapshot',
    )
    return { indexTree, worktreeTree }
  } finally {
    await rm(scratchRoot, { recursive: true, force: true }).catch(() => undefined)
  }
}

export async function applyTreeDelta(input: {
  readonly projectPath: string
  readonly workingPath: string
  readonly from: string
  readonly to: string
  readonly cached: boolean
  readonly operation: string
}) {
  const scratchRoot = await mkdtemp(path.join(tmpdir(), 'openwaggle-handoff-patch-'))
  const patchPath = path.join(scratchRoot, 'state.patch')
  try {
    await requiredGitWithEnv(
      input.projectPath,
      // Pinned against a person's configuration and environment, so `git apply` reads every
      // changed path's real bytes: the a/ and b/ prefixes, no color, paths from the repository
      // root (not relative to a subfolder), no text conversion, no external diff, every
      // submodule's change in the short format, and three context lines, as an option and in
      // GIT_DIFF_OPTS, which wins over the option.
      [
        ...['diff', '--binary', '--full-index', ...GIT_PATCH_PREFIX_OPTIONS],
        ...['--no-color', '--no-relative', '--no-textconv', '--no-ext-diff'],
        ...['--ignore-submodules=none', '--submodule=short', PATCH_CONTEXT],
        ...[`--output=${patchPath}`, input.from, input.to, '--'],
      ],
      { GIT_DIFF_OPTS: PATCH_CONTEXT },
      `Preparing ${input.operation}`,
    )
    await requiredGit(
      input.workingPath,
      [
        'apply',
        ...(input.cached ? ['--cached'] : []),
        '--allow-empty',
        '--binary',
        '--whitespace=nowarn',
        patchPath,
      ],
      `Applying ${input.operation}`,
    )
  } finally {
    await rm(scratchRoot, { recursive: true, force: true }).catch(() => undefined)
  }
}

/** A checkout's index tree and the tree of its files. */
export interface Trees {
  readonly indexTree: string
  readonly worktreeTree: string
}

/** The index tree and the worktree tree a handoff snapshot holds; `label` names it in an error. */
export async function snapshotTrees(projectPath: string, snapshotRef: string, label: string) {
  const [indexTree, worktreeTree] = await Promise.all([
    requiredGit(
      projectPath,
      ['rev-parse', `${snapshotRef}^1^{tree}`],
      `Reading ${label} index tree`,
    ),
    requiredGit(
      projectPath,
      ['rev-parse', `${snapshotRef}^{tree}`],
      `Reading ${label} worktree tree`,
    ),
  ])
  return { indexTree, worktreeTree }
}

export function sameTrees(left: Trees, right: Trees) {
  return left.indexTree === right.indexTree && left.worktreeTree === right.worktreeTree
}
