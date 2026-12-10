import type { GitDiffOmission, GitFileDiff } from '@shared/types/git'
import { describe, expect, it } from 'vitest'
import { mergeFileDiffsByPath, splitUnifiedDiffIntoFileDiffs } from '../turn-diff-parse'
import {
  BINARY_MODIFIED_DIFF,
  BINARY_TO_SYMLINK_DIFF,
  HUNK_SIGN_BINARY_TO_SYMLINK_DIFF,
  HUNK_SIGN_NAME,
  LINE_SEPARATOR_NAME,
  LINE_SEPARATOR_NAME_TYPE_CHANGE_DIFF,
  LINE_SEPARATOR_TEXT_EDIT_DIFF,
  LINE_SEPARATOR_TEXT_NAME,
  SPACED_BINARY_TO_SYMLINK_DIFF,
  SPACED_EMPTY_TO_SYMLINK_DIFF,
  SPACED_SYMLINK_TO_BINARY_DIFF,
  SPACED_TEXT_EDIT_DIFF,
  SYMLINK_TO_BINARY_DIFF,
} from './binary-type-change.test-fixtures'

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
 * Ported from main's `mergeDiffsByPath` (status-handler-merge.unit.test.ts at 8d12df6ff), which
 * main ran only before the first commit, so a file whose type changed reached the diff panel as
 * two rows with one card id in any repository with a commit. Sorting is no longer the merge's:
 * each caller keeps the order it gives.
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

  /*
   * The diff library reads the first file of a patch, so two sections of a type change drew only
   * the deletion. One modification holds both: both modes, one hunk of the old lines then the new.
   */
  it('writes a type change as one modification holding both sides, with the counts summed', () => {
    const merged = mergeFileDiffsByPath([
      file('link.txt', `${DELETED}${DELETED_HUNK}`, 0, 1),
      file('link.txt', `${ADDED}${ADDED_HUNK}`, 1, 0),
    ])

    expect(merged).toEqual([
      file(
        'link.txt',
        [
          'diff --git a/link.txt b/link.txt',
          'old mode 100644',
          'new mode 120000',
          '--- a/link.txt',
          '+++ b/link.txt',
          '@@ -1 +1 @@',
          '-hello',
          '+target.txt',
          '',
        ].join('\n'),
        1,
        1,
      ),
    ])
  })

  it('takes both object ids, an empty side and CRLF lines into the one hunk', () => {
    const emptyFile = 'diff --git a/e b/e\ndeleted file mode 100644\nindex e69de29..0000000\n'
    const link = [
      'diff --git a/e b/e',
      'new file mode 120000',
      'index 0000000..4cbb553',
      '--- /dev/null',
      '+++ b/e',
      '@@ -0,0 +1,2 @@',
      '+a\r',
      '+b',
      '\\ No newline at end of file',
      '',
    ].join('\n')

    const [merged] = mergeFileDiffsByPath([file('e', emptyFile, 0, 0), file('e', link, 2, 0)])

    expect(merged?.diff).toBe(
      [
        'diff --git a/e b/e',
        'old mode 100644',
        'new mode 120000',
        'index e69de29..4cbb553',
        '--- a/e',
        '+++ b/e',
        '@@ -0,0 +1,2 @@',
        '+a\r',
        '+b',
        '\\ No newline at end of file',
        '',
      ].join('\n'),
    )
  })

  /*
   * The lines were passed to `push` as call arguments. V8 (the Host and the renderer) throws
   * "Maximum call stack size exceeded" past about 120,000 of them, Bun only past 500,000, so this
   * runs in the Node tier too (`test:node-runtime:raw` covers src/shared). 200,000 short lines fit
   * the diff's budget, so such a file reaches the merge, and its failure failed the whole list.
   */
  it('writes a type change with more lines than a call takes arguments', () => {
    const lineCount = 200_000
    const deleted = `${DELETED}--- a/link.txt\n+++ /dev/null\n@@ -1,${String(lineCount)} +0,0 @@\n${'-x\n'.repeat(lineCount)}`

    const [merged] = mergeFileDiffsByPath([
      file('link.txt', deleted, 0, lineCount),
      file('link.txt', `${ADDED}${ADDED_HUNK}`, 1, 0),
    ])

    expect(merged?.diff).toContain(`@@ -1,${String(lineCount)} +1 @@\n-x\n`)
    expect(merged?.diff.endsWith('-x\n+target.txt\n')).toBe(true)
  })

  // Git prints a whole file's deletion or creation as one hunk; a section of two is not one.
  it('joins two sections of one path as text when one has more than one hunk', () => {
    const twoHunks = `${ADDED}--- /dev/null\n+++ b/link.txt\n@@ -0,0 +1 @@\n+a\n@@ -0,0 +2 @@\n+b\n`
    const deleted = `${DELETED}${DELETED_HUNK}`

    const [merged] = mergeFileDiffsByPath([
      file('link.txt', deleted, 0, 1),
      file('link.txt', twoHunks, 2, 0),
    ])

    expect(merged?.diff).toBe(`${deleted}${twoHunks}`)
  })

  it('joins two sections of one path as text when one is not a whole file', () => {
    const changed = 'diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -1,2 +1,2 @@\n x\n-y\n+z\n'
    const merged = mergeFileDiffsByPath([file('a', DELETED, 0, 0), file('a', changed, 1, 1)])

    expect(merged).toEqual([file('a', `${DELETED}${changed}`, 1, 1)])
  })

  it('writes a Turn’s type change the same way', () => {
    const patch = `${DELETED}${DELETED_HUNK}${ADDED}${ADDED_HUNK}`

    expect(splitUnifiedDiffIntoFileDiffs(patch).map((row) => row.diff)).toEqual([
      mergeFileDiffsByPath([
        file('link.txt', `${DELETED}${DELETED_HUNK}`, 0, 1),
        file('link.txt', `${ADDED}${ADDED_HUNK}`, 1, 0),
      ])[0]?.diff,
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
    const binary = [
      'diff --git a/a.dat b/a.dat',
      'deleted file mode 100644',
      'index 8352675..0000000',
      'Binary files a/a.dat and /dev/null differ',
      '',
    ].join('\n')
    const link = 'diff --git a/a.dat b/a.dat\nnew file mode 120000\n'
    const merged = mergeFileDiffsByPath([
      file('a.dat', `${link}--- /dev/null\n+++ b/a.dat\n@@ -0,0 +1 @@\n+t\n`, 1, 0),
      file('a.dat', binary, 0, 0, 'binary'),
    ])

    expect(merged).toEqual([
      file('a.dat', `${link}--- /dev/null\n+++ b/a.dat\n${binary}`, 0, 0, 'binary'),
    ])
  })

  /*
   * The Branch diff and a Turn do not mark a binary section, so the merge reads the section's own
   * "Binary files" line: before, the binary side was taken as an empty file and the row was a text
   * modification "+1" drawing only the link, or a file emptied.
   */
  it.each([
    ['a binary file a symlink replaced', BINARY_TO_SYMLINK_DIFF, 'bin.dat'],
    ['a symlink a binary file replaced', SYMLINK_TO_BINARY_DIFF, 'bin.dat'],
    ['a binary file with a space a symlink replaced', SPACED_BINARY_TO_SYMLINK_DIFF, 'my file.bin'],
    ['a symlink with a space a binary file replaced', SPACED_SYMLINK_TO_BINARY_DIFF, 'my link'],
    [
      'a binary file with U+2028 before "@@" a symlink replaced',
      HUNK_SIGN_BINARY_TO_SYMLINK_DIFF,
      HUNK_SIGN_NAME,
    ],
  ])('makes a binary row of %s in a Turn, as numstat counts it', (_name, diff, path) => {
    const [row, ...rest] = splitUnifiedDiffIntoFileDiffs(diff)

    expect(rest).toEqual([])
    expect(row).toMatchObject({ path, additions: 0, deletions: 0, omitted: 'binary' })
    expect(row?.diff).toMatch(/(?<=^|\n)Binary files [^\n]+ differ\n/u)
  })

  /*
   * Git ends a file line with a tab when the name has a space (`+++ b/my empty\t`), and a section
   * with no lines names its path only in its header, so the two sections had different paths.
   */
  it('names a Turn row with a space in its path without the tab Git adds', () => {
    expect(
      splitUnifiedDiffIntoFileDiffs(`${SPACED_EMPTY_TO_SYMLINK_DIFF}${SPACED_TEXT_EDIT_DIFF}`).map(
        (row) => [row.path, row.additions, row.deletions, row.omitted],
      ),
    ).toEqual([
      ['my empty', 1, 0, undefined],
      ['my text.txt', 1, 1, undefined],
    ])
  })

  // Git ends a line only at LF: U+2028 in a name is no line start, so it holds no binary line.
  it('does not read a name with U+2028 around "GIT binary patch" as a binary section', () => {
    const [deleted = '', created = ''] = LINE_SEPARATOR_NAME_TYPE_CHANGE_DIFF.split(/(?=^diff )/mu)

    const [row, ...rest] = mergeFileDiffsByPath([
      file(LINE_SEPARATOR_NAME, deleted, 0, 1),
      file(LINE_SEPARATOR_NAME, created, 1, 0),
    ])

    expect(rest).toEqual([])
    expect(row).toMatchObject({ path: LINE_SEPARATOR_NAME, additions: 1, deletions: 1 })
    expect(row?.omitted).toBeUndefined()
    expect(row?.diff).toContain('\nold mode 100644\nnew mode 120000\n')
  })

  /*
   * Git ends a line only at LF. JavaScript's `.` stops at U+2028 and U+2029 and a multiline `^`
   * starts a line after them, so a Turn dropped a file so named, or split it at "diff --git ".
   */
  it('keeps a Turn file whose name holds U+2028 or U+2029, with its counts', () => {
    const diff = `${LINE_SEPARATOR_NAME_TYPE_CHANGE_DIFF}${LINE_SEPARATOR_TEXT_EDIT_DIFF}`

    expect(
      splitUnifiedDiffIntoFileDiffs(diff).map((row) => [row.path, row.additions, row.deletions]),
    ).toEqual([
      [LINE_SEPARATOR_TEXT_NAME, 1, 1],
      [LINE_SEPARATOR_NAME, 1, 1],
    ])
  })

  // As the Working tree marks it: a binary row is a "Binary" card, not a diff without lines.
  it('marks a binary file changed in place binary in a Turn', () => {
    expect(splitUnifiedDiffIntoFileDiffs(BINARY_MODIFIED_DIFF)).toEqual([
      file('plain.dat', BINARY_MODIFIED_DIFF, 0, 0, 'binary'),
    ])
  })

  it('returns the same list when no path repeats', () => {
    const files = [file('a.ts', 'a', 1, 0), file('b.ts', 'b', 0, 1)]

    expect(mergeFileDiffsByPath(files)).toBe(files)
  })
})
