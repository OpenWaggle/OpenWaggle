import { copyFile, lstat, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { GitDiffOmission, GitDiffResult, GitFileDiff } from '@shared/types/git'
import { createBoundedDiffParser } from './bounded-diff-parse'
import { resolveRepositoryRoot } from './repository-root'
import { runGit, streamGit } from './shared'
import { DIFF_GIT_MAX_BUFFER, GIT_LITERAL_PATHS, GIT_RAW_PATHS } from './status-constants'
import { listUntrackedFiles } from './untracked-files'

/**
 * The content the working-tree diff keeps, in UTF-16 code units: the 8 MiB the whole diff was
 * allowed before. A file past it is listed without content. Also Git's `core.bigFileThreshold`
 * for the diff, so Git does not load a larger file to diff it and calls it binary instead.
 */
export const WORKING_TREE_DIFF_BUDGET = DIFF_GIT_MAX_BUFFER
/**
 * Untracked files the working-tree diff lists and reads. Git reads each one under the 2-minute
 * read limit, and 1,000 files already average 8 KiB each of the budget; past it, a folder of
 * generated files would only add rows without content. The rest are counted, not listed.
 */
export const UNTRACKED_DIFF_FILE_LIMIT = 1_000
const FAILED_TO_LOAD_DIFF_MESSAGE = 'Failed to load Git diff.'
const STAT_BATCH_SIZE = 64

/** The tree a repository with no commit yet is compared against: the empty tree. */
async function baseRevision(root: string) {
  const head = await runGit(root, ['rev-parse', '--verify', '--quiet', 'HEAD'])
  if (head.code === 0) return 'HEAD'
  const empty = await runGit(root, ['hash-object', '-t', 'tree', '--stdin'], { input: '' })
  return empty.code === 0 ? empty.stdout.trim() : null
}

/** The paths that still name a file, symlink included; a path that went away is dropped. */
async function presentPaths(root: string, paths: readonly string[]) {
  const present: string[] = []
  for (let start = 0; start < paths.length; start += STAT_BATCH_SIZE) {
    const batch = paths.slice(start, start + STAT_BATCH_SIZE)
    const found = await Promise.all(
      batch.map(async (entry) =>
        (await lstat(path.join(root, entry)).catch(() => null)) ? entry : null,
      ),
    )
    for (const entry of found) if (entry !== null) present.push(entry)
  }
  return present
}

/**
 * Runs `read` with an index that is the repository's own plus an intent-to-add entry for each of
 * `untracked`, so a diff against HEAD shows them as new files. A copy: the real index is never
 * written. Without one (none could be added), `read` gets no environment and the files stay out.
 */
async function withUntrackedIndex<T>(
  root: string,
  untracked: readonly string[],
  read: (env: Readonly<Record<string, string>> | undefined) => Promise<T>,
) {
  const present = await presentPaths(root, untracked)
  if (present.length === 0) return read(undefined)
  const scratch = await mkdtemp(path.join(tmpdir(), 'openwaggle-diff-index-'))
  try {
    const index = path.join(scratch, 'index')
    const gitIndex = await runGit(root, ['rev-parse', '--git-path', 'index'])
    if (gitIndex.code === 0) {
      // A repository that never staged anything has no index file yet.
      await copyFile(path.resolve(root, gitIndex.stdout.trim()), index).catch(() => undefined)
    }
    const env = { GIT_INDEX_FILE: index }
    const added = await runGit(
      root,
      [
        ...GIT_LITERAL_PATHS,
        'add',
        '--intent-to-add',
        '--pathspec-from-file=-',
        '--pathspec-file-nul',
      ],
      { env, input: present.join('\0') },
    )
    return await read(added.code === 0 ? env : undefined)
  } finally {
    await rm(scratch, { recursive: true, force: true }).catch(() => undefined)
  }
}

/** A row for a file with no content to show: Git's header for a new file, nothing else. */
function headerOnlyRow(filePath: string, omitted: GitDiffOmission) {
  const mode = omitted === 'nested-repository' ? '160000' : '100644'
  const quoted = JSON.stringify(filePath).slice(1, -1)
  const row: GitFileDiff = {
    path: filePath,
    diff: `diff --git a/${quoted} b/${quoted}\nnew file mode ${mode}\n`,
    additions: 0,
    deletions: 0,
    omitted,
  }
  return row
}

/** A file Git called binary because it passed the size threshold is too large, not binary. */
async function sizedOmission(root: string, file: GitFileDiff) {
  if (file.omitted !== 'binary') return file
  const details = await lstat(path.join(root, file.path)).catch(() => null)
  if (details === null || details.size <= WORKING_TREE_DIFF_BUDGET) return file
  const resized: GitFileDiff = { ...file, omitted: 'too-large' }
  return resized
}

/**
 * Every listed untracked path the diff did not show: a nested repository, or a file that went away
 * or whose name Git could not hand back, so every file Status counts has a row.
 */
function rowsForUnshownUntracked(shown: readonly GitFileDiff[], untracked: readonly string[]) {
  const shownPaths = new Set(shown.map((file) => file.path))
  return untracked
    .filter((entry) => !shownPaths.has(entry))
    .map((entry) => headerOnlyRow(entry, entry.endsWith('/') ? 'nested-repository' : 'unreadable'))
}

function byPath(left: GitFileDiff, right: GitFileDiff) {
  if (left.path === right.path) return 0
  return left.path < right.path ? -1 : 1
}

/**
 * The working tree against HEAD (the empty tree before the first commit), untracked files included
 * as new files (ADR 0079). Read as Git writes it: each file keeps its content while the diff stays
 * within `WORKING_TREE_DIFF_BUDGET`, and a larger, binary or unreadable file is a row without
 * content, so no single file fails the panel. At most `UNTRACKED_DIFF_FILE_LIMIT` untracked files
 * are listed; the rest are counted in `untrackedNotListed`.
 */
export async function getWorkingTreeDiff(projectPath: string) {
  const root = (await resolveRepositoryRoot(projectPath)) ?? projectPath
  const [base, listing] = await Promise.all([
    baseRevision(root),
    listUntrackedFiles(root, UNTRACKED_DIFF_FILE_LIMIT),
  ])
  if (base === null) {
    const failure: GitDiffResult = {
      ok: false,
      code: 'unknown',
      message: FAILED_TO_LOAD_DIFF_MESSAGE,
    }
    return failure
  }
  const untracked = listing?.paths ?? []
  const parser = createBoundedDiffParser(WORKING_TREE_DIFF_BUDGET)
  const diffed = await withUntrackedIndex(
    root,
    untracked.filter((entry) => !entry.endsWith('/')),
    (env) =>
      streamGit(
        root,
        [
          ...GIT_RAW_PATHS,
          '-c',
          `core.bigFileThreshold=${String(WORKING_TREE_DIFF_BUDGET)}`,
          /*
           * `git diff` hides a submodule whose only change is an untracked file, which Status
           * lists. As a default, not the flag, it still yields to `submodule.<name>.ignore`, as
           * Status does.
           */
          '-c',
          'diff.ignoreSubmodules=none',
          'diff',
          '--patch',
          '--find-renames',
          '--no-ext-diff',
          base,
        ],
        (chunk) => parser.push(chunk),
        env === undefined ? {} : { env },
      ),
  )
  if (diffed.code !== 0) {
    const failure: GitDiffResult = {
      ok: false,
      code: 'unknown',
      message: diffed.stderr.trim() || FAILED_TO_LOAD_DIFF_MESSAGE,
    }
    return failure
  }
  const shown = await Promise.all(parser.end().map((file) => sizedOmission(root, file)))
  const notListed = (listing?.total ?? 0) - untracked.length
  const result: GitDiffResult = {
    ok: true,
    files: [...shown, ...rowsForUnshownUntracked(shown, untracked)].sort(byPath),
    ...(notListed > 0 ? { untrackedNotListed: notListed } : {}),
  }
  return result
}
