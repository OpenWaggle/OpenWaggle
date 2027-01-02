import type { GitChangeStats, GitDiffResult } from '@shared/types/git'
import type { GitExecResult } from '../../adapters/git/run-git'
import { resolveDefaultBranchRevision, resolveLocalDefaultBranchRevision } from './default-ref'
import { englishGitMessages, resolveRepositoryRoot, untrackedFilesHidden } from './repository-root'
import { isGitRepository, runGit } from './shared'
import { GIT_RAW_PATHS, NUMSTAT_GIT_MAX_BUFFER, NUMSTAT_OPTIONS } from './status-constants'
import { type LineStats, type ParsedPorcelainEntry, parseNumstat } from './status-parse'
import { NOT_A_REPOSITORY_MESSAGE } from './status-work-tree'
import { countAllUntrackedLines, listUntrackedFiles } from './untracked-files'
import { getWorkingTreeDiff } from './working-tree-diff'

/**
 * A tracked numstat's run options: `--raw` prints about 2.5 times porcelain's output, so it has its
 * own limit; with English messages where its failure is read.
 */
export function numstatRead(readsFailure: boolean) {
  const limit = { maxBuffer: NUMSTAT_GIT_MAX_BUFFER }
  return readsFailure ? { ...limit, env: englishGitMessages() } : limit
}

function expandUntrackedDirectories(
  porcelain: readonly ParsedPorcelainEntry[],
  untrackedPaths: readonly string[],
) {
  const expanded = porcelain.filter(
    (entry) =>
      entry.status !== 'untracked' ||
      !entry.path.endsWith('/') ||
      !untrackedPaths.some((untrackedPath) => untrackedPath.startsWith(entry.path)),
  )
  const knownPaths = new Set(expanded.map((entry) => entry.path))
  for (const untrackedPath of untrackedPaths) {
    if (knownPaths.has(untrackedPath)) continue
    expanded.push({
      path: untrackedPath,
      status: 'untracked',
      staged: false,
      unstaged: true,
    })
  }
  return expanded
}

/**
 * Line counts of the untracked files, from `countAllUntrackedLines` in `untracked-files.ts`. Paths
 * are repository-relative, so Git runs at the root.
 */
async function loadUntrackedNumstat(projectPath: string, paths: readonly string[]) {
  if (paths.length === 0) return new Map<string, LineStats>()
  const root = (await resolveRepositoryRoot(projectPath)) ?? projectPath
  return (await countAllUntrackedLines(root, paths)) ?? new Map<string, LineStats>()
}

/**
 * Whether there can be untracked files to count. `git status` names each untracked file or
 * folder, but not a folder that replaced a deleted or unmerged tracked file (` D thing` or
 * `UU thing` alone for `thing/inner.txt`), so a deletion or an unmerged entry lists them too,
 * unless the repository hides untracked files. A tree with none of them costs no walk; one with a
 * deletion or a conflict costs one `git config` read, or the walk.
 */
async function mayHaveUntrackedFiles(
  projectPath: string,
  porcelain: readonly ParsedPorcelainEntry[],
) {
  if (porcelain.some((entry) => entry.status === 'untracked')) return true
  if (!porcelain.some((entry) => entry.status === 'deleted' || entry.unmerged === true)) {
    return false
  }
  return !(await untrackedFilesHidden(projectPath))
}

export async function resolveUntrackedStatus(
  projectPath: string,
  porcelain: readonly ParsedPorcelainEntry[],
) {
  if (!(await mayHaveUntrackedFiles(projectPath, porcelain))) {
    return { porcelain, numstat: new Map<string, LineStats>() }
  }
  const paths = (await listUntrackedFiles(projectPath))?.paths ?? []
  return {
    porcelain: expandUntrackedDirectories(porcelain, paths),
    numstat: await loadUntrackedNumstat(projectPath, paths),
  }
}

/** A numstat's counts, or none when Git failed. */
export function successfulNumstat(result: GitExecResult) {
  return result.code === 0 ? parseNumstat(result.stdout) : new Map<string, LineStats>()
}

/**
 * A path's deletion and the untracked file at it, counted as the Working tree's one row of both
 * counts them (`mergeFileDiffsByPath`): summed, or none when a side is binary, as Git counts a
 * path with a binary side and as a binary file counts everywhere else.
 */
function withBothSides(deleted: LineStats | undefined, file: LineStats) {
  if (deleted === undefined) return file
  if (deleted.binary === true || file.binary === true) {
    return { additions: 0, deletions: 0, binary: true as const } satisfies LineStats
  }
  const both: LineStats = {
    additions: deleted.additions + file.additions,
    deletions: deleted.deletions + file.deletions,
  }
  return both
}

/**
 * Each file's counts: the numstat against the base when it ran, with the untracked counts for
 * the paths it lacks; else the staged and unstaged numstats summed.
 */
export function resolveNumstat(
  numstatHeadResult: GitExecResult,
  staged: ReadonlyMap<string, LineStats>,
  unstaged: ReadonlyMap<string, LineStats>,
  untracked: ReadonlyMap<string, LineStats>,
) {
  if (numstatHeadResult.code === 0) {
    const combined = parseNumstat(numstatHeadResult.stdout)
    // A file taken out of the index but kept on disk counts its deletion and the file, as the tree does.
    for (const [path, stats] of untracked) {
      combined.set(path, withBothSides(combined.get(path), stats))
    }
    return combined
  }
  const merged = new Map(staged)
  for (const [path, stats] of unstaged) {
    const current = merged.get(path)
    merged.set(path, {
      additions: (current?.additions ?? 0) + stats.additions,
      deletions: (current?.deletions ?? 0) + stats.deletions,
    })
  }
  return merged
}

async function resolveExistingBaseCandidate(projectPath: string, requested: string) {
  // Linked PR/MR baseRef is often a bare branch name (e.g. "develop" or "main") that may only
  // exist locally as a remote-tracking ref (`origin/<name>`). Prefer `origin/<name>` first so
  // worktrees and stale local branches compare against the tracked target, then fall back to raw.
  const candidates = requested.includes('/') ? [requested] : [`origin/${requested}`, requested]
  for (const candidate of candidates) {
    const verify = await runGit(projectPath, ['rev-parse', '--verify', `${candidate}^{commit}`])
    if (verify.code === 0) return candidate
  }
  return null
}

async function resolveAutomaticOrExplicitBase(projectPath: string, baseRef: string) {
  const requested = baseRef.trim()
  const automatic = requested === ''
  if (automatic) {
    const resolved = await resolveDefaultBranchRevision(projectPath)
    return { automatic, resolved, alreadyVerified: resolved !== null }
  }
  const resolved = await resolveExistingBaseCandidate(projectPath, requested)
  return { automatic, resolved, alreadyVerified: resolved !== null, missingRef: requested }
}

async function resolveMergeBaseAgainstHead(
  projectPath: string,
  baseRef: string,
  alreadyVerified = false,
) {
  const headResult = await runGit(projectPath, ['rev-parse', '--verify', '--quiet', 'HEAD'])
  if (!alreadyVerified) {
    const verify = await runGit(projectPath, ['rev-parse', '--verify', `${baseRef}^{commit}`])
    if (verify.code !== 0) return { ok: false as const, code: 'bad-revision' as const }
  }
  if (headResult.code !== 0) return { ok: true as const, mergeBase: null }

  const mergeBaseResult = await runGit(projectPath, ['merge-base', baseRef, 'HEAD'])
  const mergeBase = mergeBaseResult.code === 0 ? mergeBaseResult.stdout.trim() : ''
  const headSha = headResult.stdout.trim()
  return {
    ok: true as const,
    mergeBase: mergeBase.length > 0 && mergeBase !== headSha ? mergeBase : null,
  }
}

/**
 * A working-tree diff returned for an `All` request whose base adds nothing. `showsWorkingTree`
 * marks it for an explicit base as well as Automatic; only Automatic also claims it fell back, so
 * an explicit base never shows the "no default branch" notice. `automatic` carries what Automatic
 * resolved, and is undefined for an explicit base.
 */
function tagWorkingTreeFallback(
  diff: GitDiffResult,
  automatic: { readonly resolvedBaseRef?: string } | undefined,
) {
  if (!diff.ok) return diff
  const tagged: GitDiffResult = {
    ...diff,
    showsWorkingTree: true,
    ...(automatic === undefined ? {} : { ...automatic, automaticFellBackToWorkingTree: true }),
  }
  return tagged
}

/**
 * Combined branch + working-tree diff from the merge-base with `baseRef` (or the default branch)
 * through uncommitted edits and untracked files. Falls back to the working-tree diff when already
 * on the default branch or when no default branch resolves.
 */
export async function getGitAllChangesDiff(projectPath: string, baseRef: string) {
  if (!(await isGitRepository(projectPath))) {
    const failure: GitDiffResult = {
      ok: false,
      code: 'not-git-repo',
      message: NOT_A_REPOSITORY_MESSAGE,
    }
    return failure
  }

  const base = await resolveAutomaticOrExplicitBase(projectPath, baseRef)
  if (!base.automatic && base.resolved === null) {
    const failure: GitDiffResult = {
      ok: false,
      code: 'bad-revision',
      message: `Base ref "${base.missingRef}" could not be resolved.`,
    }
    return failure
  }
  if (base.resolved === null || base.resolved === '') {
    const fallback = await getWorkingTreeDiff(projectPath)
    return tagWorkingTreeFallback(fallback, base.automatic ? {} : undefined)
  }

  const resolvedBase = await resolveMergeBaseAgainstHead(
    projectPath,
    base.resolved,
    base.alreadyVerified,
  )
  if (!resolvedBase.ok) {
    const failure: GitDiffResult = {
      ok: false,
      code: 'bad-revision',
      message: `Base ref "${base.resolved}" could not be resolved.`,
    }
    return failure
  }

  if (resolvedBase.mergeBase === null) {
    const workingTree = await getWorkingTreeDiff(projectPath)
    return tagWorkingTreeFallback(
      workingTree,
      base.automatic ? { resolvedBaseRef: base.resolved } : undefined,
    )
  }

  const combined = await getWorkingTreeDiff(projectPath, resolvedBase.mergeBase)
  if (!combined.ok) return combined
  return {
    ...combined,
    ...(base.automatic ? { resolvedBaseRef: base.resolved } : {}),
  } satisfies GitDiffResult
}

/**
 * Combined branch + working-tree stats relative to the local default branch merge-base, computed
 * offline whenever HEAD has diverged from the default ref so Header and Session Summary match
 * Changes `All` without blocking `getGitStatus` on network calls.
 */
export async function readBranchChangesStats(
  projectPath: string,
  branch: string,
  untrackedNumstat: ReadonlyMap<string, LineStats>,
  submodules: readonly string[] = [],
) {
  if (branch === 'unknown') return undefined
  const defaultRef = await resolveLocalDefaultBranchRevision(projectPath)
  if (!defaultRef) return undefined

  const resolvedBase = await resolveMergeBaseAgainstHead(projectPath, defaultRef, true)
  if (!resolvedBase.ok || resolvedBase.mergeBase === null) return undefined

  const numstatResult = await runGit(
    projectPath,
    [
      ...GIT_RAW_PATHS,
      ...submodules,
      'diff',
      '--no-relative',
      ...NUMSTAT_OPTIONS,
      resolvedBase.mergeBase,
      '--',
    ],
    numstatRead(true),
  )
  if (numstatResult.code !== 0) return undefined

  const statsByPath = new Map(parseNumstat(numstatResult.stdout))
  for (const [filePath, stats] of untrackedNumstat) {
    const existing = statsByPath.get(filePath)
    statsByPath.set(
      filePath,
      existing === undefined
        ? stats
        : {
            additions: existing.additions + stats.additions,
            deletions: existing.deletions + stats.deletions,
          },
    )
  }
  let additions = 0
  let deletions = 0
  for (const stats of statsByPath.values()) {
    additions += stats.additions
    deletions += stats.deletions
  }
  const result: GitChangeStats = { filesChanged: statsByPath.size, additions, deletions }
  return result
}
