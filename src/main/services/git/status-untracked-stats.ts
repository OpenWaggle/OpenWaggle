import { resolveRepositoryRoot, untrackedFilesHidden } from './repository-root'
import type { LineStats, ParsedPorcelainEntry } from './status-parse'
import { countAllUntrackedLines, listUntrackedFiles } from './untracked-files'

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
