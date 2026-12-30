import type { GitDiffResult, GitFileDiff } from '@shared/types/git'
import { mergeFileDiffsByPath } from '@shared/utils/turn-diff-parse'
import { runGit } from './shared'
import { streamGit } from '../../adapters/git/stream-git'
import { createLogger } from '../../logger'
import {
  chargeRow,
  createBoundedDiffParser,
  headerOnlyRow,
  NO_LINES,
  createDiffBudget,
  type DiffBudget,
  PINNED_DIFF_CONFIG,
  UNTRACKED_DIFF_FILE_LIMIT,
  WORKING_TREE_DIFF_BUDGET,
  WORKING_TREE_DIFF_HEADER_BUDGET,
} from './bounded-diff-parse'
import { PINNED_DIFF_OPTIONS } from '@shared/utils/git-patch-paths'
import {
  DIFF_TOO_LARGE_MESSAGE,
  GIT_RAW_PATHS,
  NUMSTAT_GIT_MAX_BUFFER,
  NUMSTAT_OPTIONS,
  SCRATCH_INDEX_CONFIG,
  UNTRACKED_NUMSTAT_OPTIONS,
} from './status-constants'
import { parseNumstat, withSubmoduleCounts } from './status-parse'
import { inspectUntrackedFiles, type UntrackedFile, withIntentToAddIndex } from './untracked-files'
import {
  englishGitMessages,
  filesOfFailedFilter,
  resolveRepositoryRoot,
  submoduleDiffConfig,
  trackedFilesOfFailedFilter,
  untrackedFilesHidden,
} from './repository-root'
import { listUntrackedFiles } from './untracked-files'

const logger = createLogger('working-tree-diff')
const FAILED_TO_LOAD_DIFF_MESSAGE = 'Failed to load Git diff.'

type LineCounts = ReadonlyMap<string, { readonly additions: number; readonly deletions: number }>

/** The untracked files the tree lists: none, with no walk, when the repository hides them. */
async function listShownUntrackedFiles(root: string, untrackedHidden: boolean) {
  if (untrackedHidden) return { paths: [], total: 0 }
  return listUntrackedFiles(root, UNTRACKED_DIFF_FILE_LIMIT)
}

/** The tree a repository with no commit yet is compared against: the empty tree. */
export async function baseRevision(root: string) {
  const head = await runGit(root, ['rev-parse', '--verify', '--quiet', 'HEAD'])
  if (head.code === 0) return 'HEAD'
  const empty = await runGit(root, ['hash-object', '-t', 'tree', '--stdin'], { input: '' })
  return empty.code === 0 ? empty.stdout.trim() : null
}

/**
 * A file Git called binary only because it passed `core.bigFileThreshold` is text too large to
 * show: it gets the line counts Status gives it (Git's own threshold), not 0 and 0.
 */
function withThresholdCounts(rows: readonly GitFileDiff[], counts: LineCounts) {
  return rows.map((row) => {
    const counted = row.omitted === 'binary' ? counts.get(row.path) : undefined
    if (counted === undefined || counted.additions + counted.deletions === 0) return row
    const resized: GitFileDiff = { ...row, omitted: 'too-large', ...counted }
    return resized
  })
}

/**
 * Tracked and staged changes against `base`, with the repository's own index: renames between
 * tracked files are paired, and an untracked file never is, as in Status and the commit dialog.
 */
async function diffTracked(
  root: string,
  base: string,
  submodules: readonly string[],
  budget: DiffBudget,
  pathspecs: readonly string[],
) {
  const before = { ...budget }
  const parser = createBoundedDiffParser(budget)
  // Paths start with `--`, or the revision does: a file named HEAD would make it ambiguous.
  const paths = pathspecs.length > 0 ? pathspecs : ['--']
  const diffed = await streamGit(
    root,
    [
      ...PINNED_DIFF_CONFIG,
      ...submodules,
      'diff',
      ...PINNED_DIFF_OPTIONS,
      '--find-renames',
      base,
      ...paths,
    ],
    (chunk) => parser.push(chunk),
    { env: englishGitMessages() },
  )
  if (diffed.code !== 0) {
    Object.assign(budget, before)
    return { ok: false, message: diffed.stderr.trim() } as const
  }
  // A file whose type changed is two sections of one path: one row, as the panel keys cards by path.
  const rows = mergeFileDiffsByPath(parser.end())
  if (!rows.some((row) => row.omitted === 'binary')) return { ok: true, rows } as const
  const counted = await runGit(
    root,
    [...GIT_RAW_PATHS, 'diff', ...NUMSTAT_OPTIONS, '--find-renames', base, ...paths],
    { maxBuffer: NUMSTAT_GIT_MAX_BUFFER },
  )
  const counts = counted.code === 0 ? parseNumstat(counted.stdout) : new Map()
  return { ok: true, rows: withThresholdCounts(rows, counts) } as const
}

/**
 * The tracked changes. A required clean filter that fails (git-lfs missing on the Host) ends the
 * whole diff, so its changed files are left out once and listed as unreadable, as untracked files
 * are; any other failure, or more files than a retry leaves out, is the list's error.
 */
async function readTrackedRows(
  root: string,
  base: string,
  submodules: readonly string[],
  budget: DiffBudget,
) {
  const first = await diffTracked(root, base, submodules, budget, [])
  if (first.ok) return first
  const filtered = await trackedFilesOfFailedFilter(root, first.message, base, submodules)
  if (filtered === null) return first
  const retried = await diffTracked(root, base, submodules, budget, filtered.pathspecs)
  if (!retried.ok) return retried
  const unreadable = [...filtered.files].map(([entry, change]) =>
    headerOnlyRow(entry, 'unreadable', NO_LINES, change === 'A'),
  )
  for (const row of unreadable) chargeRow(budget, row.diff.length, row.path)
  return { ok: true, rows: [...retried.rows, ...unreadable] } as const
}

/** Splits files by the content left: once their sizes pass it, Git is not asked to read them. */
function splitBySize(files: readonly UntrackedFile[], contentUnits: number) {
  const included: string[] = []
  const excluded: string[] = []
  let total = 0
  for (const file of files) {
    if (total + file.size <= contentUnits) {
      total += file.size
      included.push(file.path)
    } else {
      excluded.push(file.path)
    }
  }
  return { included, excluded }
}

/**
 * Added lines Git counts for each untracked file it can read, as `git diff --numstat` does: a
 * binary file counts 0. What Status adds to its totals, and what a row without content shows.
 * Null when Git could not count them.
 */
async function untrackedLineCounts(root: string, paths: readonly string[]) {
  const { readable } = await inspectUntrackedFiles(root, paths)
  if (readable.length === 0) return new Map<string, { additions: number; deletions: number }>()
  const count = (files: readonly string[]) =>
    withIntentToAddIndex(root, files, (env) =>
      runGit(
        root,
        [
          ...GIT_RAW_PATHS,
          ...SCRATCH_INDEX_CONFIG,
          'diff',
          ...UNTRACKED_NUMSTAT_OPTIONS,
          '--no-renames',
        ],
        { env },
      ),
    )
  const files = readable.map((file) => file.path)
  let counted = await count(files)
  const filtered = counted?.code ? await filesOfFailedFilter(root, counted.stderr, files) : null
  if (filtered?.size) counted = await count(files.filter((entry) => !filtered.has(entry)))
  if (counted === null) return null
  if (counted.code !== 0) {
    logger.warn('Could not count the lines of untracked files', { stderr: counted.stderr.trim() })
    return null
  }
  return parseNumstat(counted.stdout)
}

/**
 * The untracked files' patches, or null (logged) when Git could not show them. A required clean
 * filter that fails ends the whole diff, so its files are left out (unreadable rows) and the rest
 * are diffed once more.
 */
async function diffUntracked(root: string, paths: readonly string[], budget: DiffBudget) {
  const first = await diffUntrackedOnce(root, paths, budget)
  if (first === null || Array.isArray(first)) return first
  const filtered = await filesOfFailedFilter(root, first.stderr, paths)
  const retried =
    filtered.size > 0
      ? await diffUntrackedOnce(
          root,
          paths.filter((entry) => !filtered.has(entry)),
          budget,
        )
      : first
  if (retried === null || Array.isArray(retried)) return retried
  logger.warn('Could not diff untracked files', { stderr: retried.stderr })
  return null
}

async function diffUntrackedOnce(root: string, paths: readonly string[], budget: DiffBudget) {
  if (paths.length === 0) return []
  const before = { ...budget }
  const parser = createBoundedDiffParser(budget)
  const diffed = await withIntentToAddIndex(root, paths, (env) =>
    streamGit(
      root,
      [
        ...PINNED_DIFF_CONFIG,
        ...SCRATCH_INDEX_CONFIG,
        'diff',
        ...PINNED_DIFF_OPTIONS,
        '--no-renames',
      ],
      (chunk) => parser.push(chunk),
      { env },
    ),
  )
  if (diffed?.code === 0) return parser.end()
  Object.assign(budget, before)
  if (diffed !== null) return { stderr: diffed.stderr.trim() }
  return null
}

function tooLargeRow(filePath: string, counts: LineCounts | null) {
  const counted = counts?.get(filePath)
  if (counted === undefined) return headerOnlyRow(filePath, 'too-large')
  // Git counts no lines in a binary file.
  return headerOnlyRow(filePath, counted.additions === 0 ? 'binary' : 'too-large', counted)
}

/**
 * A row for every listed untracked file: its patch while the content fits; a row without content
 * when its size passes what is left (with Git's line counts), when Git could not read it, or for a
 * nested repository, which Git does not look into.
 */
async function readUntrackedRows(root: string, untracked: readonly string[], budget: DiffBudget) {
  const nested = untracked.filter((entry) => entry.endsWith('/'))
  const files = untracked.filter((entry) => !entry.endsWith('/'))
  const { readable, unreadable } = await inspectUntrackedFiles(root, files)
  const { included, excluded } = splitBySize(readable, budget.contentUnits)
  const shown = (await diffUntracked(root, included, budget)) ?? []
  const counts = excluded.length > 0 ? await untrackedLineCounts(root, excluded) : null
  const shownPaths = new Set(shown.map((row) => row.path))
  const rowsWithoutContent = [
    ...excluded.map((entry) => tooLargeRow(entry, counts)),
    ...[...unreadable, ...included.filter((entry) => !shownPaths.has(entry))].map((entry) =>
      headerOnlyRow(entry, 'unreadable'),
    ),
    ...nested.map((entry) => headerOnlyRow(entry, 'nested-repository')),
  ]
  for (const row of rowsWithoutContent) chargeRow(budget, row.diff.length, row.path)
  return [...shown, ...rowsWithoutContent]
}

function byPath(left: GitFileDiff, right: GitFileDiff) {
  if (left.path === right.path) return 0
  return left.path < right.path ? -1 : 1
}

function failure(code: 'unknown' | 'diff-too-large', message: string) {
  const result: GitDiffResult = { ok: false, code, message }
  return result
}

/**
 * The working tree against HEAD (the empty tree before the first commit), untracked files included
 * as new files (ADR 0079). Read as Git writes it: each file keeps its content while the diff stays
 * within `WORKING_TREE_DIFF_BUDGET`, and a larger, binary or unreadable untracked file is a row
 * without content, so no untracked file fails the panel. At most `UNTRACKED_DIFF_FILE_LIMIT`
 * untracked files are listed; the rest are counted in `untrackedNotListed`. Past
 * `WORKING_TREE_DIFF_HEADER_BUDGET` of rows the answer is diff-too-large.
 */
export async function getWorkingTreeDiff(projectPath: string, explicitBase?: string) {
  const root = (await resolveRepositoryRoot(projectPath)) ?? projectPath
  const untrackedHidden = untrackedFilesHidden(root)
  const [base, listing, submodules] = await Promise.all([
    explicitBase === undefined ? baseRevision(root) : Promise.resolve(explicitBase),
    untrackedHidden.then((hidden) => listShownUntrackedFiles(root, hidden)),
    untrackedHidden.then((hidden) => submoduleDiffConfig(root, hidden)),
  ])
  if (base === null) return failure('unknown', FAILED_TO_LOAD_DIFF_MESSAGE)
  const budget = createDiffBudget(WORKING_TREE_DIFF_BUDGET, WORKING_TREE_DIFF_HEADER_BUDGET)
  const tracked = await readTrackedRows(root, base, submodules, budget)
  if (!tracked.ok) return failure('unknown', tracked.message || FAILED_TO_LOAD_DIFF_MESSAGE)
  const untracked = listing?.paths ?? []
  const untrackedRows = await readUntrackedRows(root, untracked, budget)
  if (budget.overflowed) return failure('diff-too-large', DIFF_TOO_LARGE_MESSAGE)
  const notListed = (listing?.total ?? 0) - untracked.length
  const result: GitDiffResult = {
    ok: true,
    // A path that is a staged deletion and an untracked file (`git rm --cached`) is one row of both.
    files: [
      ...mergeFileDiffsByPath([...tracked.rows.map(withSubmoduleCounts), ...untrackedRows]),
    ].sort(byPath),
    ...(notListed > 0 ? { untrackedNotListed: notListed } : {}),
    ...(listing === null ? { untrackedUnavailable: true } : {}),
  }
  return result
}
