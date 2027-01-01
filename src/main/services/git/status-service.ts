import type { GitDiffFailure, GitDiffResult, GitStatusSummary } from '@shared/types/git'
import { PINNED_DIFF_OPTIONS } from '@shared/utils/git-patch-paths'
import { mergeFileDiffsByPath } from '@shared/utils/turn-diff-parse'
import type { GitExecResult } from '../../adapters/git/run-git'
import { readBranchChangesStats } from './all-changes-diff'
import { resolveDefaultBranchRevision } from './default-ref'
import {
  resolveRepositoryRoot,
  submoduleDiffConfig,
  trackedFilesOfFailedFilter,
  untrackedFilesHidden,
} from './repository-root'
import { isGitRepository, runGit } from './shared'
import { NOT_A_REPOSITORY_MESSAGE, statusUnavailable, workTreeAndBranch } from './status-work-tree'
import {
  DIFF_GIT_MAX_BUFFER,
  DIFF_TOO_LARGE_MESSAGE,
  GIT_PARSE_INT_RADIX,
  GIT_RAW_PATHS,
  NUMSTAT_OPTIONS,
} from './status-constants'
import { buildChangedFiles, type LineStats, parsePorcelain, parseUnifiedDiff } from './status-parse'
import {
  numstatRead,
  resolveNumstat,
  resolveUntrackedStatus,
  successfulNumstat,
} from './status-untracked-stats'
import { baseRevision, getWorkingTreeDiff } from './working-tree-diff'

const STATUS_READ_FAILED_MESSAGE = 'Could not read the working tree.'

export async function getGitStatus(projectPath: string) {
  const results = await loadGitStatusCommandResults(projectPath)
  if (results === null) return statusUnavailable(projectPath)
  /*
   * A failed read is not a clean tree.
   * The exit code was ignored, so a `git status` that failed - an index.lock held by another git process is
   * the everyday case - parsed as empty stdout and was reported as `clean: true` with no changed files. The
   * renderer's guard against exactly this only sees a rejected call, so Commit offered nothing to commit and
   * the quick action showed a clean tree, both silently. Throwing puts it on the path that guard watches.
   */
  if (results.porcelainResult.code !== 0) {
    throw new Error(gitStatusReadFailureMessage(results.porcelainResult.stderr))
  }
  const branch = await resolveBranchName(projectPath, results.branchResult)
  const aheadBehind = parseAheadBehind(results.upstreamResult)
  const rawPorcelain = parsePorcelain(results.porcelainResult.stdout)
  const untracked = await resolveUntrackedStatus(projectPath, rawPorcelain)
  const porcelain = untracked.porcelain
  const stagedNumstat = successfulNumstat(results.stagedNumstatResult)
  const unstagedNumstat = new Map(successfulNumstat(results.unstagedNumstatResult))
  for (const [path, stats] of untracked.numstat) unstagedNumstat.set(path, stats)
  const numstat = resolveNumstat(
    results.numstatHeadResult,
    stagedNumstat,
    unstagedNumstat,
    untracked.numstat,
  )
  const changedFiles = buildChangedFiles(porcelain, numstat)
  const branchChanges = await readBranchChangesStats(
    projectPath,
    branch,
    untracked.numstat,
    results.submodules,
  )

  return {
    branch,
    additions: sumChangedFiles(changedFiles, 'additions'),
    deletions: sumChangedFiles(changedFiles, 'deletions'),
    filesChanged: changedFiles.length,
    changedFiles,
    stagedChanges: summarizeChangeKind(porcelain, stagedNumstat, 'staged'),
    unstagedChanges: summarizeChangeKind(porcelain, unstagedNumstat, 'unstaged'),
    ...(branchChanges === undefined ? {} : { branchChanges }),
    clean: changedFiles.length === 0,
    ahead: aheadBehind.ahead,
    behind: aheadBehind.behind,
    hasUpstream: results.upstreamResult.code === 0,
  } satisfies GitStatusSummary
}

function gitStatusReadFailureMessage(stderr: string) {
  return stderr.trim()
    ? `Could not read the working tree: ${stderr.trim()}`
    : STATUS_READ_FAILED_MESSAGE
}

export async function getGitDiff(projectPath: string) {
  if (!(await isGitRepository(projectPath))) {
    const result: GitDiffResult = {
      ok: false,
      code: 'not-git-repo',
      message: NOT_A_REPOSITORY_MESSAGE,
    }
    return result
  }
  return getWorkingTreeDiff(projectPath)
}

/**
 * Translate a failed diff command into a typed failure.
 *
 * These paths used to throw, so the working-tree scope surfaced a raw IPC rejection where the
 * branch scope returned a typed failure for the very same condition. An over-large diff is
 * enough to trigger it: git's output exceeding the buffer normalises to `code: 1` with empty
 * stderr, so the message would not even have said what went wrong.
 */
function diffCommandFailure(result: GitExecResult, fallback: string) {
  if (result.maxBufferExceeded === true) {
    const failure: GitDiffFailure = {
      ok: false,
      code: 'diff-too-large',
      message: DIFF_TOO_LARGE_MESSAGE,
    }
    return failure
  }
  const failure: GitDiffFailure = {
    ok: false,
    code: 'unknown',
    message: result.stderr.trim() || fallback,
  }
  return failure
}

/**
 * Branch diff: changes on HEAD relative to the merge-base with a base ref (three-dot diff).
 *
 * An empty base ref means the panel's "Automatic" option, which resolves to the repository's
 * default branch. It used to fall through to the working-tree diff, which made Automatic a
 * silent duplicate of the Working tree scope while the label promised a decision (#157).
 * When no default branch can be resolved - a fresh repository with no remote and no created
 * default branch - the working-tree diff remains the only honest answer.
 */
export async function getGitBranchDiff(projectPath: string, baseRef: string) {
  if (!(await isGitRepository(projectPath))) {
    const value: GitDiffResult = {
      ok: false,
      code: 'not-git-repo',
      message: NOT_A_REPOSITORY_MESSAGE,
    }
    return value
  }
  const requested = baseRef.trim()
  const automatic = requested === ''
  const trimmed = automatic ? await resolveDefaultBranchRevision(projectPath) : requested
  if (trimmed === null || trimmed === '') {
    // Say so rather than passing off a working-tree diff as a branch diff.
    const fallback = await getGitDiff(projectPath)
    const returned: GitDiffResult =
      fallback.ok && automatic ? { ...fallback, automaticFellBackToWorkingTree: true } : fallback
    return returned
  }

  const verify = await runGit(projectPath, ['rev-parse', '--verify', `${trimmed}^{commit}`])
  if (verify.code !== 0) {
    const value: GitDiffResult = {
      ok: false,
      code: 'bad-revision',
      message: `Base ref "${trimmed}" could not be resolved.`,
    }
    return value
  }
  const result = await runGit(
    projectPath,
    [...GIT_RAW_PATHS, 'diff', ...PINNED_DIFF_OPTIONS, '--find-renames', `${trimmed}...HEAD`, '--'],
    { maxBuffer: DIFF_GIT_MAX_BUFFER },
  )
  if (result.code !== 0) {
    return diffCommandFailure(result, 'Failed to load branch diff.')
  }
  const value: GitDiffResult = {
    ok: true,
    files: result.stdout.trim() ? mergeFileDiffsByPath(parseUnifiedDiff(result.stdout)) : [],
    // Only report a ref the caller did not choose: Automatic has to be auditable.
    ...(automatic ? { resolvedBaseRef: trimmed } : {}),
  }
  return value
}

/** Under `status.showUntrackedFiles=no` the numstats leave out what `git status` hides. */
async function statusSubmoduleConfig(projectPath: string) {
  if (!(await untrackedFilesHidden(projectPath))) return []
  return submoduleDiffConfig(projectPath, true)
}

/** The status reads of a work tree; null for a folder that is none, as `isGitRepository` says. */
async function loadGitStatusCommandResults(projectPath: string) {
  // Paths from the repository root, as the Changes panel reads them, whatever `diff.relative` says.
  const submodules = await statusSubmoduleConfig(projectPath)
  const numstat = [...GIT_RAW_PATHS, ...submodules, 'diff', '--no-relative']
  const [
    workTreeResult,
    porcelainResult,
    numstatHeadResult,
    stagedNumstatResult,
    unstagedNumstatResult,
    upstreamResult,
  ] = await Promise.all([
    runGit(projectPath, ['rev-parse', '--is-inside-work-tree', '--abbrev-ref', 'HEAD']),
    runGit(projectPath, [...GIT_RAW_PATHS, 'status', '--porcelain=v1', '-z']),
    // Each revision ends with `--`: a file named HEAD at the top would make the name ambiguous.
    runGit(projectPath, [...numstat, ...NUMSTAT_OPTIONS, 'HEAD', '--'], numstatRead(true)),
    runGit(projectPath, [...numstat, '--cached', ...NUMSTAT_OPTIONS], numstatRead(false)),
    runGit(projectPath, [...numstat, ...NUMSTAT_OPTIONS], numstatRead(true)),
    runGit(projectPath, ['rev-list', '--left-right', '--count', 'HEAD...@{upstream}', '--']),
  ])
  const { insideWorkTree, branchResult } = workTreeAndBranch(workTreeResult)
  if (!insideWorkTree) return null
  const counted = await numstatAgainstBase(projectPath, numstat, numstatHeadResult)
  return {
    branchResult,
    porcelainResult,
    ...(await numstatsWithoutFailedFilter(projectPath, numstat, submodules, counted.base, {
      numstatHeadResult: counted.numstatHeadResult,
      unstagedNumstatResult,
    })),
    stagedNumstatResult,
    upstreamResult,
    submodules,
  }
}

/**
 * The numstat against the tree the Working tree list compares with: HEAD, or before the first
 * commit the empty tree. Summing the staged and unstaged numstats there counted a staged file
 * edited again twice, so Status, the header and the commit dialog disagreed with the tree.
 */
async function numstatAgainstBase(
  projectPath: string,
  numstat: readonly string[],
  numstatHeadResult: GitExecResult,
) {
  if (numstatHeadResult.code === 0) return { base: 'HEAD', numstatHeadResult }
  const base = await baseRevision(projectPath)
  if (base === null || base === 'HEAD') return { base: 'HEAD', numstatHeadResult }
  const counted = await runGit(
    projectPath,
    [...numstat, ...NUMSTAT_OPTIONS, base, '--'],
    numstatRead(true),
  )
  return { base, numstatHeadResult: counted }
}

/**
 * The numstats again without the changed files of a required clean filter that failed, which
 * ended them: the Working tree list shows those files unreadable with no counts, and the others
 * keep theirs in both. Any other failure is kept, as before.
 */
async function numstatsWithoutFailedFilter(
  projectPath: string,
  numstat: readonly string[],
  submodules: readonly string[],
  base: string,
  first: {
    readonly numstatHeadResult: GitExecResult
    readonly unstagedNumstatResult: GitExecResult
  },
) {
  const failed = first.numstatHeadResult.code !== 0 ? first.numstatHeadResult : null
  if (failed === null) return first
  // Root-relative paths, checked from the root: a project may be a subfolder of its repository.
  const root = (await resolveRepositoryRoot(projectPath)) ?? projectPath
  const filtered = await trackedFilesOfFailedFilter(root, failed.stderr, base, submodules)
  if (filtered === null) return first
  const { pathspecs } = filtered
  const [numstatHeadResult, unstagedNumstatResult] = await Promise.all([
    runGit(projectPath, [...numstat, ...NUMSTAT_OPTIONS, base, ...pathspecs], numstatRead(false)),
    runGit(projectPath, [...numstat, ...NUMSTAT_OPTIONS, ...pathspecs], numstatRead(false)),
  ])
  return { numstatHeadResult, unstagedNumstatResult }
}

async function resolveBranchName(
  projectPath: string,
  branchResult: Awaited<ReturnType<typeof runGit>>,
) {
  const branch = branchResult.stdout.trim() || 'unknown'
  if (branch !== 'HEAD') return branch

  const hashResult = await runGit(projectPath, ['rev-parse', '--short', 'HEAD'])
  return hashResult.code === 0 ? `detached@${hashResult.stdout.trim()}` : branch
}

function parseAheadBehind(upstreamResult: Awaited<ReturnType<typeof runGit>>) {
  const [aheadStr, behindStr] =
    upstreamResult.code === 0 ? upstreamResult.stdout.trim().split('\t') : []
  return {
    ahead: Number.parseInt(aheadStr ?? '0', GIT_PARSE_INT_RADIX) || 0,
    behind: Number.parseInt(behindStr ?? '0', GIT_PARSE_INT_RADIX) || 0,
  }
}

function summarizeChangeKind(
  porcelain: readonly ReturnType<typeof parsePorcelain>[number][],
  numstat: ReadonlyMap<string, LineStats>,
  kind: 'staged' | 'unstaged',
) {
  const paths = new Set(porcelain.filter((entry) => entry[kind]).map((entry) => entry.path))
  for (const path of numstat.keys()) paths.add(path)
  let additions = 0
  let deletions = 0
  for (const path of paths) {
    const stats = numstat.get(path)
    additions += stats?.additions ?? 0
    deletions += stats?.deletions ?? 0
  }
  return { filesChanged: paths.size, additions, deletions }
}

function sumChangedFiles(
  changedFiles: GitStatusSummary['changedFiles'],
  key: 'additions' | 'deletions',
) {
  return changedFiles.reduce((sum, file) => sum + file[key], 0)
}
