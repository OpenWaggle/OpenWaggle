import { describe, expect, it } from 'vitest'
import {
  parseTurnDiffFilesFromUnifiedDiff,
  splitUnifiedDiffIntoFileDiffs,
  sumDeletions,
  sumInsertions,
} from '../turn-diff-parse'
import {
  BINARY_MODIFIED_DIFF,
  BINARY_TO_SYMLINK_DIFF,
  CR_CONTENT_DIFF,
  HUNK_SIGN_BINARY_TO_SYMLINK_DIFF,
  HUNK_SIGN_NAME,
  LINE_SEPARATOR_NAME,
  LINE_SEPARATOR_NAME_TYPE_CHANGE_DIFF,
  LINE_SEPARATOR_TEXT_EDIT_DIFF,
  LINE_SEPARATOR_TEXT_NAME,
  NEW_BINARY_DIFF,
  SPACED_BINARY_TO_SYMLINK_DIFF,
  SPACED_EMPTY_TO_SYMLINK_DIFF,
  SPACED_SYMLINK_TO_BINARY_DIFF,
  SPACED_TEXT_EDIT_DIFF,
  SYMLINK_TO_BINARY_DIFF,
} from './binary-type-change.test-fixtures'

const SAMPLE_DIFF = `diff --git a/src/b.ts b/src/b.ts
index 111..222 100644
--- a/src/b.ts
+++ b/src/b.ts
@@ -1,2 +1,3 @@
 context
+added line
-removed line
diff --git a/src/a.ts b/src/a.ts
new file mode 100644
--- /dev/null
+++ b/src/a.ts
@@ -0,0 +1,2 @@
+first
+second
`

/** `link.txt` replaced by a symlink, as Git prints it, and one other file. */
const TYPE_CHANGE_DIFF = [
  'diff --git a/link.txt b/link.txt',
  'deleted file mode 100644',
  '--- a/link.txt',
  '+++ /dev/null',
  '@@ -1 +0,0 @@',
  '-hello',
  'diff --git a/link.txt b/link.txt',
  'new file mode 120000',
  '--- /dev/null',
  '+++ b/link.txt',
  '@@ -0,0 +1 @@',
  '+target.txt',
  '\\ No newline at end of file',
  'diff --git a/other.txt b/other.txt',
  '--- a/other.txt',
  '+++ b/other.txt',
  '@@ -1 +1 @@',
  '-a',
  '+b',
  '',
].join('\n')

describe('parseTurnDiffFilesFromUnifiedDiff', () => {
  it('returns per-file additions/deletions sorted by path', () => {
    const files = parseTurnDiffFilesFromUnifiedDiff(SAMPLE_DIFF)
    expect(files).toEqual([
      { path: 'src/a.ts', additions: 2, deletions: 0 },
      { path: 'src/b.ts', additions: 1, deletions: 1 },
    ])
  })

  /*
   * Git prints a file whose type changed as two sections of one path, so a Turn's summary listed
   * it twice and the transcript's card counted one file more than the Turns tab.
   */
  it('lists a file whose type changed once, its two sections summed', () => {
    const files = parseTurnDiffFilesFromUnifiedDiff(TYPE_CHANGE_DIFF)

    expect(files).toEqual([
      { path: 'link.txt', additions: 1, deletions: 1 },
      { path: 'other.txt', additions: 1, deletions: 1 },
    ])
    expect([sumInsertions(files), sumDeletions(files)]).toEqual([2, 2])
  })

  /*
   * `--numstat` counts a path with a binary side as binary, `- -`, so the chat's card counted the
   * link's line (+1) beside a Turn header that did not.
   */
  it.each([
    [BINARY_TO_SYMLINK_DIFF, 'bin.dat'],
    [SYMLINK_TO_BINARY_DIFF, 'bin.dat'],
    [SPACED_BINARY_TO_SYMLINK_DIFF, 'my file.bin'],
    [SPACED_SYMLINK_TO_BINARY_DIFF, 'my link'],
    [HUNK_SIGN_BINARY_TO_SYMLINK_DIFF, HUNK_SIGN_NAME],
  ])(
    'counts no lines for a type change with a binary side, and says it is binary',
    (diff, path) => {
      expect(parseTurnDiffFilesFromUnifiedDiff(diff)).toEqual([
        { path, additions: 0, deletions: 0, binary: true },
      ])
    },
  )

  // The chat's card showed +0 -0 for a binary file: the summary did not say it was binary.
  it('says a binary file changed in place or added is binary, and a text file is not', () => {
    expect(
      parseTurnDiffFilesFromUnifiedDiff(`${BINARY_MODIFIED_DIFF}${NEW_BINARY_DIFF}${SAMPLE_DIFF}`),
    ).toEqual([
      { path: 'n.dat', additions: 0, deletions: 0, binary: true },
      { path: 'plain.dat', additions: 0, deletions: 0, binary: true },
      { path: 'src/a.ts', additions: 2, deletions: 0 },
      { path: 'src/b.ts', additions: 1, deletions: 1 },
    ])
  })

  // Git ends a line only at LF, not at U+2028 or U+2029, which a name may hold.
  it('keeps a file whose name holds U+2028 or U+2029, with its counts', () => {
    expect(
      parseTurnDiffFilesFromUnifiedDiff(
        `${LINE_SEPARATOR_NAME_TYPE_CHANGE_DIFF}${LINE_SEPARATOR_TEXT_EDIT_DIFF}`,
      ),
    ).toEqual([
      { path: LINE_SEPARATOR_TEXT_NAME, additions: 1, deletions: 1 },
      { path: LINE_SEPARATOR_NAME, additions: 1, deletions: 1 },
    ])
  })

  /*
   * Only a section's header holds Git's binary line, and Git ends lines only at LF: a line of
   * content with CRs around "GIT binary patch" counted +0 -0 where numstat says 1 1.
   */
  it('counts the lines of a text section whose content reads like a binary line', () => {
    expect(parseTurnDiffFilesFromUnifiedDiff(CR_CONTENT_DIFF)).toEqual([
      { path: 'cr.txt', additions: 1, deletions: 1 },
    ])
  })

  // Git ends a file line with a tab when the name has a space; a section without lines has none.
  it('names a path with a space without the tab Git adds', () => {
    expect(
      parseTurnDiffFilesFromUnifiedDiff(`${SPACED_EMPTY_TO_SYMLINK_DIFF}${SPACED_TEXT_EDIT_DIFF}`),
    ).toEqual([
      { path: 'my empty', additions: 1, deletions: 0 },
      { path: 'my text.txt', additions: 1, deletions: 1 },
    ])
  })

  it('totals insertions/deletions across files', () => {
    const files = parseTurnDiffFilesFromUnifiedDiff(SAMPLE_DIFF)
    expect(sumInsertions(files)).toBe(3)
    expect(sumDeletions(files)).toBe(1)
  })

  it('returns an empty list for an empty diff', () => {
    expect(parseTurnDiffFilesFromUnifiedDiff('')).toEqual([])
    expect(parseTurnDiffFilesFromUnifiedDiff('   \n  ')).toEqual([])
  })

  it('parses rename-only diffs with zero line changes', () => {
    const renameDiff = `diff --git a/old.ts b/new.ts\nsimilarity index 100%\nrename from old.ts\nrename to new.ts\n`
    expect(parseTurnDiffFilesFromUnifiedDiff(renameDiff)).toEqual([
      { path: 'new.ts', additions: 0, deletions: 0 },
    ])
  })

  it('normalizes CRLF input before parsing', () => {
    const crlf = SAMPLE_DIFF.replace(/\n/g, '\r\n')
    expect(parseTurnDiffFilesFromUnifiedDiff(crlf)).toEqual([
      { path: 'src/a.ts', additions: 2, deletions: 0 },
      { path: 'src/b.ts', additions: 1, deletions: 1 },
    ])
  })
})

describe('splitUnifiedDiffIntoFileDiffs', () => {
  it('returns empty for an empty diff', () => {
    expect(splitUnifiedDiffIntoFileDiffs('')).toEqual([])
  })

  it('splits into per-file GitFileDiff entries with counts and reconstructed blocks', () => {
    const result = splitUnifiedDiffIntoFileDiffs(SAMPLE_DIFF)
    expect(result.map((file) => file.path)).toEqual(['src/a.ts', 'src/b.ts'])
    expect(result[0]).toMatchObject({ path: 'src/a.ts', additions: 2, deletions: 0 })
    expect(result[0]?.diff.startsWith('diff --git ')).toBe(true)
    expect(result[1]).toMatchObject({ path: 'src/b.ts', additions: 1, deletions: 1 })
  })
})
