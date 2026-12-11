import { describe, expect, it } from 'vitest'
import {
  parseTurnDiffFilesFromUnifiedDiff,
  splitUnifiedDiffIntoFileDiffs,
} from '../turn-diff-parse'
import {
  BARE_RENAME_AND_MODE_DIFF,
  BLANK_CONTEXT_NO_NEWLINE_DIFF,
  COLORED_TURN_DIFF,
  CRLF_CONTENT_DIFF,
  HEADER_LIKE_CONTENT_DIFF,
  PLAIN_TURN_DIFF,
  PREFIXED_RENAME_AND_MODE_DIFF,
  QUOTED_HEADER_ONLY_DIFF,
  QUOTED_NAMES_DIFF,
  RENAMED_AND_EDITED_DIFF,
  RENAMED_TO_TRAILING_LINE_SEPARATOR_DIFF,
  RENAMED_TO_TRAILING_SPACE_DIFF,
  SPACED_FOLDER_DIFF,
} from './git-section-paths.test-fixtures'

interface Counted {
  readonly path: string
  readonly additions: number
  readonly deletions: number
}

/** Each row's path and counts, in code-unit order so the expectation does not hang on a locale. */
function counted(rows: readonly Counted[]) {
  return rows
    .map((row) => [row.path, row.additions, row.deletions] as const)
    .toSorted(([left], [right]) => (left < right ? -1 : 1))
}

describe("a Turn section's path", () => {
  // The --- line came first and named the old path; the Working tree and Branch tabs name the new.
  it('names a file renamed and edited by its new path, its patch keeping the old', () => {
    const [row, ...rest] = splitUnifiedDiffIntoFileDiffs(RENAMED_AND_EDITED_DIFF)

    expect(rest).toEqual([])
    expect(row).toMatchObject({ path: 'new.txt', additions: 1, deletions: 1 })
    expect(row?.diff).toContain('\nrename from old.txt\nrename to new.txt\n')
    expect(parseTurnDiffFilesFromUnifiedDiff(RENAMED_AND_EDITED_DIFF)).toEqual([
      { path: 'new.txt', additions: 1, deletions: 1 },
    ])
  })

  /*
   * Git C-quotes a name with a tab, a double quote, a backslash or a control character even with
   * core.quotePath=false ("b/tab\there.txt"), and no path pattern matched it, so the file had no row.
   */
  it('gives a file whose name Git quotes its row, the name unquoted', () => {
    const diff = `${QUOTED_NAMES_DIFF}${QUOTED_HEADER_ONLY_DIFF}`
    const expected = [
      ['\u0001ctl.txt', 1, 1],
      ['back\\slash.txt', 1, 1],
      ['quote"name.txt', 1, 1],
      ['quoted\tbin.dat', 0, 0],
      ['tab\there.txt', 1, 1],
      ['tab\tmoved.txt', 0, 0],
    ]

    expect(counted(splitUnifiedDiffIntoFileDiffs(diff))).toEqual(expected)
    expect(counted(parseTurnDiffFilesFromUnifiedDiff(diff))).toEqual(expected)
  })

  /*
   * "diff --git a/X b/Y" is ambiguous when X holds " b/": a section with no file or rename line
   * (a mode-only change, a binary file) read "c/mode.sh b/a b/c/mode.sh". Both sides name one path.
   */
  it('names each file under a folder whose name holds " b/"', () => {
    const expected = [
      ['a b/c/bin.dat', 0, 0],
      ['a b/c/edit.txt', 1, 1],
      ['a b/c/gone.txt', 0, 1],
      ['a b/c/mode.sh', 0, 0],
      ['a b/c/moved.txt', 0, 0],
      ['a b/c/new.txt', 1, 0],
    ]

    expect(counted(splitUnifiedDiffIntoFileDiffs(SPACED_FOLDER_DIFF))).toEqual(expected)
    expect(counted(parseTurnDiffFilesFromUnifiedDiff(SPACED_FOLDER_DIFF))).toEqual(expected)
  })

  /*
   * A pure rename ends with its `rename to` line, so as a Turn's last section its new name ends
   * the patch, and trimming the whole patch cut a trailing space or U+2028 off the name.
   */
  it.each([
    [RENAMED_TO_TRAILING_SPACE_DIFF, 'zz end '],
    [RENAMED_TO_TRAILING_LINE_SEPARATOR_DIFF, 'zz end\u2028'],
  ])('keeps the end of a name a last-section rename gives', (diff, path) => {
    expect(splitUnifiedDiffIntoFileDiffs(diff).map((row) => row.path)).toEqual([path])
    expect(parseTurnDiffFilesFromUnifiedDiff(diff)).toEqual([{ path, additions: 0, deletions: 0 }])
  })

  /*
   * A header names one path twice unless a rename or copy line follows, so two matching halves
   * mean no prefixes; `a/x b/x` is a bare rename only with its rename line, which names b/x.
   */
  it.each([
    ['without prefixes', BARE_RENAME_AND_MODE_DIFF],
    ["with Git's prefixes", PREFIXED_RENAME_AND_MODE_DIFF],
  ])('reads the header both forms can write by its rename line, %s', (_form, diff) => {
    expect(counted(splitUnifiedDiffIntoFileDiffs(diff))).toEqual([
      ['b/x', 0, 0],
      ['x', 0, 0],
    ])
    expect(counted(parseTurnDiffFilesFromUnifiedDiff(diff))).toEqual([
      ['b/x', 0, 0],
      ['x', 0, 0],
    ])
  })

  // A content line `-- a/x` is the patch line `--- a/x`, which was skipped as a file line.
  it('counts lines of content that read like a header, by each hunk’s own counts', () => {
    const expected = [
      ['f.txt', 1, 1],
      ['g.txt', 3, 0],
    ]
    expect(counted(splitUnifiedDiffIntoFileDiffs(HEADER_LIKE_CONTENT_DIFF))).toEqual(expected)
    expect(counted(parseTurnDiffFilesFromUnifiedDiff(HEADER_LIKE_CONTENT_DIFF))).toEqual(expected)
  })

  it('counts a hunk with an empty context line and missing-newline markers, as numstat does', () => {
    expect(counted(splitUnifiedDiffIntoFileDiffs(BLANK_CONTEXT_NO_NEWLINE_DIFF))).toEqual([
      ['f.txt', 3, 2],
    ])
  })

  // The Turn readers turned CRLF into LF, so a CRLF file's card lost its CRs the Branch card keeps.
  it('keeps the CRs of a file with CRLF line ends in its row’s patch', () => {
    const [row, ...rest] = splitUnifiedDiffIntoFileDiffs(CRLF_CONTENT_DIFF)

    expect(rest).toEqual([])
    expect(row).toMatchObject({
      path: 'w.txt',
      additions: 1,
      deletions: 1,
      diff: CRLF_CONTENT_DIFF,
    })
  })

  // A Turn stored under color.diff=always had no rows: no line started `diff --git `.
  it('reads a Turn stored in color as the same patch written plain', () => {
    expect(splitUnifiedDiffIntoFileDiffs(COLORED_TURN_DIFF)).toEqual(
      splitUnifiedDiffIntoFileDiffs(PLAIN_TURN_DIFF),
    )
    expect(parseTurnDiffFilesFromUnifiedDiff(COLORED_TURN_DIFF)).toEqual([
      { path: 'bin.dat', additions: 0, deletions: 0, binary: true },
      { path: 'm.c', additions: 2, deletions: 2 },
      { path: 'moved.txt', additions: 0, deletions: 0 },
      { path: 'new.txt', additions: 1, deletions: 0 },
    ])
  })

  /*
   * Review round 3 of #610 (A-P3d). Text before a patch's first "diff --git " line, such as a
   * commit message a stored patch may carry, is no section. Read as one, "note note" passed for a
   * header written without prefixes and gave a file named note a row of its own.
   */
  it('gives the text before the first section no row, even a line shaped like a bare header', () => {
    const diff = `note note\n\n${PLAIN_TURN_DIFF}`
    const expected = counted(parseTurnDiffFilesFromUnifiedDiff(PLAIN_TURN_DIFF))

    expect(expected.length).toBeGreaterThan(0)
    expect(counted(parseTurnDiffFilesFromUnifiedDiff(diff))).toEqual(expected)
    expect(counted(splitUnifiedDiffIntoFileDiffs(diff))).toEqual(expected)
  })
})
