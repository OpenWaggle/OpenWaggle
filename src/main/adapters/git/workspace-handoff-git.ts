import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { GIT_PATCH_PREFIX_OPTIONS } from '@shared/utils/git-patch-paths'
import { runGit } from './run-git'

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

/**
 * Who a handoff snapshot's commits name. They sit under refs/openwaggle and reach no branch, and a
 * person with no Git identity (user.useConfigOnly, an empty GIT_AUTHOR_NAME) cannot write a commit
 * as themselves.
 */
const SNAPSHOT_IDENTITY = {
  GIT_AUTHOR_NAME: 'OpenWaggle',
  GIT_AUTHOR_EMAIL: 'workspace-handoff@openwaggle.invalid',
  GIT_COMMITTER_NAME: 'OpenWaggle',
  GIT_COMMITTER_EMAIL: 'workspace-handoff@openwaggle.invalid',
}

/** Commits `tree` on `parent` for a handoff snapshot, and answers the commit. */
export async function snapshotCommit(input: {
  readonly workingPath: string
  readonly tree: string
  readonly parent: string
  readonly message: string
  readonly operation: string
}) {
  return requiredGitWithEnv(
    input.workingPath,
    ['commit-tree', input.tree, '-p', input.parent, '-m', input.message],
    SNAPSHOT_IDENTITY,
    input.operation,
  )
}

export async function indexTree(workingPath: string) {
  return requiredGit(workingPath, ['write-tree'], 'Writing Workspace index snapshot')
}

/** The tree of a checkout's files: `baseTree`, then every file as `git add -A` reads it. */
async function worktreeTree(workingPath: string, baseTree: string) {
  const scratchRoot = await mkdtemp(path.join(tmpdir(), 'openwaggle-handoff-'))
  const indexFile = path.join(scratchRoot, 'index')
  const env = { GIT_INDEX_FILE: indexFile }
  try {
    await requiredGitWithEnv(workingPath, ['read-tree', baseTree], env, 'Reading Workspace index')
    // No pathspec: -A alone takes the whole tree, and GIT_LITERAL_PATHSPECS makes ":/" a file name.
    await requiredGitWithEnv(workingPath, ['add', '-A'], env, 'Snapshotting Workspace files')
    return await requiredGitWithEnv(workingPath, ['write-tree'], env, 'Writing Workspace snapshot')
  } finally {
    await rm(scratchRoot, { recursive: true, force: true }).catch(() => undefined)
  }
}

/**
 * A checkout's index tree and the tree of its files, read over that index. A capture and every
 * comparison with it read both this way: `git add -A` leaves a path it does not read as its base
 * has it (a staged file an ignore rule matches, a submodule that is not checked out), so over
 * another base the same files gave another tree.
 */
export async function workspaceTrees(workingPath: string) {
  const index = await indexTree(workingPath)
  return { indexTree: index, worktreeTree: await worktreeTree(workingPath, index) }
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
