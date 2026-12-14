import { englishGitMessages, resolveRepositoryRoot, untrackedFilesHidden } from './repository-root'
import type { GitExecResult } from '../../adapters/git/run-git'
import { type LineStats, type ParsedPorcelainEntry, parseNumstat } from './status-parse'
import { NUMSTAT_GIT_MAX_BUFFER } from './status-constants'
import { countAllUntrackedLines, listUntrackedFiles } from './untracked-files'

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
