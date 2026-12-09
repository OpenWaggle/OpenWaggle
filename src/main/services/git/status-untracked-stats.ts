import { resolveRepositoryRoot } from './repository-root'
import type { LineStats, ParsedPorcelainEntry } from './status-parse'
import { untrackedLineCounts } from './untracked-files'
import { listUntrackedFiles } from './untracked-files'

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
 * Line counts of the untracked files Git can read, from the same scratch index the Changes panel
 * diffs (`untracked-intent-index.ts`), so the header and the tree count a file alike. Paths are
 * repository-relative, so Git runs at the root. A nested repository is not counted: adding one
 * that has no commit ended the whole count with "does not have a commit checked out".
 */
async function loadUntrackedNumstat(projectPath: string, paths: readonly string[]) {
  const files = paths.filter((entry) => !entry.endsWith('/'))
  if (files.length === 0) return new Map<string, LineStats>()
  const root = (await resolveRepositoryRoot(projectPath)) ?? projectPath
  return (await untrackedLineCounts(root, files)) ?? new Map<string, LineStats>()
}

export async function resolveUntrackedStatus(
  projectPath: string,
  porcelain: readonly ParsedPorcelainEntry[],
) {
  if (!porcelain.some((entry) => entry.status === 'untracked')) {
    return { porcelain, numstat: new Map<string, LineStats>() }
  }
  const paths = (await listUntrackedFiles(projectPath))?.paths ?? []
  return {
    porcelain: expandUntrackedDirectories(porcelain, paths),
    numstat: await loadUntrackedNumstat(projectPath, paths),
  }
}
