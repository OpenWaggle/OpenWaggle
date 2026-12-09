import type { GitDiffOmission, GitFileDiff } from '@shared/types/git'

const HUNK_START = /^@@/mu

/** One patch after another, each starting on its own line. */
function joinPatches(first: string, second: string) {
  return first === '' || first.endsWith('\n') ? `${first}${second}` : `${first}\n${second}`
}

/** A section's header: all of it for a row without lines, else what comes before its first hunk. */
function headerOf(file: GitFileDiff) {
  if (file.omitted !== undefined) return file.diff
  const hunk = HUNK_START.exec(file.diff)
  return hunk === null ? file.diff : file.diff.slice(0, hunk.index)
}

/** Git counts a path with a binary side as binary; otherwise the first section's reason stands. */
function mergedOmission(first: GitDiffOmission | undefined, second: GitDiffOmission | undefined) {
  return first === 'binary' || second === 'binary' ? 'binary' : (first ?? second)
}

function mergeFileDiff(first: GitFileDiff, second: GitFileDiff) {
  const omitted = mergedOmission(first.omitted, second.omitted)
  if (omitted === undefined) {
    const merged: GitFileDiff = {
      path: first.path,
      diff: joinPatches(first.diff, second.diff),
      additions: first.additions + second.additions,
      deletions: first.deletions + second.deletions,
    }
    return merged
  }
  const binary = omitted === 'binary'
  const merged: GitFileDiff = {
    path: first.path,
    diff: joinPatches(headerOf(first), headerOf(second)),
    additions: binary ? 0 : first.additions + second.additions,
    deletions: binary ? 0 : first.deletions + second.deletions,
    omitted,
  }
  return merged
}

/**
 * One row per path, in the order each path first came. Git prints a file whose type changed (a
 * file a symlink replaced, or the reverse) as two sections, its deletion and its creation; the
 * diff panel keys a card by path, and two cards of one path take the whole panel down.
 *
 * A merged row keeps both patches and sums their counts, as main's working-tree diff did. If a
 * section has no lines the row has none either: its headers, so no partial file passes for a
 * whole one. A binary side makes the row binary with no line counts, as `git diff --numstat`
 * (`-`) and Status count it; a row too large to show keeps both sections' counts.
 */
export function mergeFileDiffsByPath(files: readonly GitFileDiff[]) {
  const byPath = new Map<string, GitFileDiff>()
  for (const file of files) {
    const known = byPath.get(file.path)
    byPath.set(file.path, known === undefined ? file : mergeFileDiff(known, file))
  }
  return byPath.size === files.length ? files : [...byPath.values()]
}
