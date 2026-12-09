import type { GitDiffOmission, GitFileDiff } from '@shared/types/git'
import { describe, expect, it } from 'vitest'
import { mergeFileDiffsByPath } from '../git-file-diff-merge'

const file = (
  path: string,
  diff: string,
  additions: number,
  deletions: number,
  omitted?: GitDiffOmission,
) => {
  const row: GitFileDiff = { path, diff, additions, deletions, ...(omitted ? { omitted } : {}) }
  return row
}

/** What `git diff` prints for a file a symlink replaced: its deletion, then the link's creation. */
const DELETED = 'diff --git a/link.txt b/link.txt\ndeleted file mode 100644\n'
const DELETED_HUNK = '--- a/link.txt\n+++ /dev/null\n@@ -1 +0,0 @@\n-hello\n'
const ADDED = 'diff --git a/link.txt b/link.txt\nnew file mode 120000\n'
const ADDED_HUNK = '--- /dev/null\n+++ b/link.txt\n@@ -0,0 +1 @@\n+target.txt\n'

/*
 * Ported from main's `mergeDiffsByPath` (status-handler-merge.unit.test.ts at 8d12df6ff), whose
 * loss let a file whose type changed reach the diff panel as two rows with one card id. Sorting
 * is no longer the merge's: each caller keeps the order it gives.
 */
describe('mergeFileDiffsByPath', () => {
  it.each([
    ['nothing', [], []],
    ['one entry', [file('a.ts', 'diff content', 3, 1)], [file('a.ts', 'diff content', 3, 1)]],
    [
      'entries with distinct paths',
      [file('a.ts', 'diff a', 1, 0), file('b.ts', 'diff b', 0, 2)],
      [file('a.ts', 'diff a', 1, 0), file('b.ts', 'diff b', 0, 2)],
    ],
    [
      'two entries for one path',
      [file('a.ts', 'first diff', 2, 1), file('a.ts', 'second diff', 3, 4)],
      [file('a.ts', 'first diff\nsecond diff', 5, 5)],
    ],
    [
      'three entries for one path',
      [file('x.ts', 'd1', 1, 0), file('x.ts', 'd2', 2, 0), file('x.ts', 'd3', 0, 3)],
      [file('x.ts', 'd1\nd2\nd3', 3, 3)],
    ],
    [
      'interleaved duplicates, in the order each path first came',
      [
        file('z.ts', 'z1', 1, 0),
        file('a.ts', 'a1', 0, 1),
        file('z.ts', 'z2', 2, 0),
        file('a.ts', 'a2', 0, 2),
      ],
      [file('z.ts', 'z1\nz2', 3, 0), file('a.ts', 'a1\na2', 0, 3)],
    ],
  ])('merges %s into one entry per path', (_label, input, expected) => {
    expect(mergeFileDiffsByPath(input)).toEqual(expected)
  })

  it('keeps both sections of a type change, each once, with the counts summed', () => {
    const merged = mergeFileDiffsByPath([
      file('link.txt', `${DELETED}${DELETED_HUNK}`, 0, 1),
      file('link.txt', `${ADDED}${ADDED_HUNK}`, 1, 0),
    ])

    expect(merged).toEqual([
      file('link.txt', `${DELETED}${DELETED_HUNK}${ADDED}${ADDED_HUNK}`, 1, 1),
    ])
  })

  /*
   * A merged row's lines are only whole when every section's are. A section without its lines
   * (too large for what the diff had left) makes the row a row without lines: each section's
   * header, up to its first hunk, with the counts of both, as Status counts them.
   */
  it('makes a row without lines of a section too large to show and one shown', () => {
    const merged = mergeFileDiffsByPath([
      file('link.txt', DELETED, 0, 300_000, 'too-large'),
      file('link.txt', `${ADDED}${ADDED_HUNK}`, 1, 0),
    ])

    expect(merged).toEqual([
      file(
        'link.txt',
        `${DELETED}${ADDED}--- /dev/null\n+++ b/link.txt\n`,
        1,
        300_000,
        'too-large',
      ),
    ])
  })

  /*
   * Git counts a path with a binary side as binary (`-` in `--numstat`, read as 0 by Status), so
   * the merged row is binary with no lines, whatever the other side counted.
   */
  it('makes a binary row of a binary section and a text section, without line counts', () => {
    const binary = 'diff --git a/a.dat b/a.dat\ndeleted file mode 100644\nBinary files differ\n'
    const link = 'diff --git a/a.dat b/a.dat\nnew file mode 120000\n'
    const merged = mergeFileDiffsByPath([
      file('a.dat', `${link}--- /dev/null\n+++ b/a.dat\n@@ -0,0 +1 @@\n+t\n`, 1, 0),
      file('a.dat', binary, 0, 0, 'binary'),
    ])

    expect(merged).toEqual([
      file('a.dat', `${link}--- /dev/null\n+++ b/a.dat\n${binary}`, 0, 0, 'binary'),
    ])
  })

  it('returns the same list when no path repeats', () => {
    const files = [file('a.ts', 'a', 1, 0), file('b.ts', 'b', 0, 1)]

    expect(mergeFileDiffsByPath(files)).toBe(files)
  })
})
