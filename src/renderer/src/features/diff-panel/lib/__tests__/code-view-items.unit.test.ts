import type { GitFileDiff } from '@shared/types/git'
import {
  RENAMED_AND_EDITED_DIFF,
  SPACED_FOLDER_DIFF,
} from '@shared/utils/__tests__/git-section-paths.test-fixtures'
import { mergeFileDiffsByPath, splitUnifiedDiffIntoFileDiffs } from '@shared/utils/turn-diff-parse'
import { describe, expect, it } from 'vitest'
import {
  createCodeViewItemDecorator,
  parseCodeViewItems,
  type ReviewAnnotation,
} from '../code-view-items'
import { fileChangeStats } from '../navigator-tree'

const FILE: GitFileDiff = {
  path: 'src/example.ts',
  additions: 1,
  deletions: 1,
  diff: 'diff --git a/src/example.ts b/src/example.ts\n--- a/src/example.ts\n+++ b/src/example.ts\n@@ -1 +1 @@\n-const before = 1\n+const after = 2\n',
}

describe('per-view CodeView item identity', () => {
  it('keeps existing items stable when a later parsed file is appended', () => {
    const decorate = createCodeViewItemDecorator()
    const parsed = parseCodeViewItems([FILE])
    const initial = decorate(parsed, new Map())
    const later = parseCodeViewItems([
      {
        ...FILE,
        path: 'src/later.ts',
        diff: FILE.diff.replaceAll('src/example.ts', 'src/later.ts'),
      },
    ])
    const appended = decorate([...parsed, ...later], new Map())

    expect(appended[0]).toBe(initial[0])
    expect(appended).toHaveLength(2)
  })

  it('updates annotation additions, edits, and removals without reusing stale versions', () => {
    const decorate = createCodeViewItemDecorator()
    const parsed = parseCodeViewItems([FILE])
    const initial = decorate(parsed, new Map())
    const annotation: ReviewAnnotation = {
      side: 'additions',
      lineNumber: 1,
      metadata: { kind: 'draft', filePath: FILE.path },
    }
    const annotations = new Map([[FILE.path, [annotation]]])
    const added = decorate(parsed, annotations)
    expect(added[0]).not.toBe(initial[0])
    expect(added[0]?.annotations).toEqual([annotation])
    expect(added[0]?.version).not.toBe(initial[0]?.version)
    expect(decorate(parsed, annotations)[0]).toBe(added[0])

    const saved: ReviewAnnotation = {
      ...annotation,
      metadata: { kind: 'pending', filePath: FILE.path, commentId: 'comment-1' },
    }
    const edited = decorate(parsed, new Map([[FILE.path, [saved]]]))
    expect(edited[0]).not.toBe(added[0])
    expect(edited[0]?.annotations).toEqual([saved])
    expect(edited[0]?.version).not.toBe(added[0]?.version)

    const removed = decorate(parsed, new Map())
    expect(removed[0]?.annotations).toEqual([])
    expect(removed[0]?.version).toBe(initial[0]?.version)
  })

  it('does not reuse an old patch or another view’s item for the same path', () => {
    const decorate = createCodeViewItemDecorator()
    const parsed = parseCodeViewItems([FILE])
    const initial = decorate(parsed, new Map())
    const revised = parseCodeViewItems([
      { ...FILE, diff: FILE.diff.replace('after = 2', 'after = 3') },
    ])
    const updated = decorate(revised, new Map())

    expect(updated[0]).not.toBe(initial[0])
    expect(updated[0]?.version).not.toBe(initial[0]?.version)
    expect(createCodeViewItemDecorator()(parsed, new Map())[0]).not.toBe(initial[0])
  })
})

/*
 * A file the Session Host lists without content (too large, binary, unreadable, a nested
 * repository) sends a header-only patch. It still needs an item, or its tree row opens nothing.
 */
describe('header-only patches', () => {
  it('gives each file listed without content an item to open', () => {
    const rows: GitFileDiff[] = [
      {
        path: 'big.log',
        additions: 9,
        deletions: 0,
        omitted: 'too-large',
        diff: 'diff --git a/big.log b/big.log\nnew file mode 100644\n--- /dev/null\n+++ b/big.log\n',
      },
      {
        path: 'x.png',
        additions: 0,
        deletions: 0,
        omitted: 'binary',
        diff: 'diff --git a/x.png b/x.png\nnew file mode 100644\nindex 0000000..1111111\nBinary files /dev/null and b/x.png differ\n',
      },
      {
        path: 'gone.txt',
        additions: 0,
        deletions: 0,
        omitted: 'unreadable',
        diff: 'diff --git a/gone.txt b/gone.txt\nnew file mode 100644\n',
      },
      {
        path: 'vendor/',
        additions: 0,
        deletions: 0,
        omitted: 'nested-repository',
        diff: 'diff --git a/vendor/ b/vendor/\nnew file mode 160000\n',
      },
      {
        path: 'empty.txt',
        additions: 0,
        deletions: 0,
        diff: 'diff --git a/empty.txt b/empty.txt\nnew file mode 100644\nindex 0000000..e69de29\n',
      },
      {
        path: 'with space.txt',
        additions: 0,
        deletions: 0,
        omitted: 'unreadable',
        diff: 'diff --git a/with space.txt b/with space.txt\nnew file mode 100644\n',
      },
    ]

    expect(parseCodeViewItems(rows).map((item) => item.filePath)).toEqual(
      rows.map((row) => row.path),
    )
  })
})

/** A section as Git prints it, as one row. */
const section = (diff: readonly string[], additions: number, deletions: number) => {
  const row: GitFileDiff = {
    path: diff[0]?.split(' b/')[1] ?? '',
    diff: `${diff.join('\n')}\n`,
    additions,
    deletions,
  }
  return row
}

/** A symlink to `target.txt` replaced by a two-line file: its deletion, then its creation. */
const SYMLINK_TO_FILE = [
  section(
    [
      'diff --git a/sym.txt b/sym.txt',
      'deleted file mode 120000',
      'index 4cbb553..0000000',
      '--- a/sym.txt',
      '+++ /dev/null',
      '@@ -1 +0,0 @@',
      '-target.txt',
      '\\ No newline at end of file',
    ],
    0,
    1,
  ),
  section(
    [
      'diff --git a/sym.txt b/sym.txt',
      'new file mode 100644',
      'index 0000000..814f4a4',
      '--- /dev/null',
      '+++ b/sym.txt',
      '@@ -0,0 +1,2 @@',
      '+one',
      '+two',
    ],
    2,
    0,
  ),
]

/** A one-line file replaced by a symlink to `target.txt`. */
const FILE_TO_SYMLINK = [
  section(
    [
      'diff --git a/link.txt b/link.txt',
      'deleted file mode 100644',
      'index ce01362..0000000',
      '--- a/link.txt',
      '+++ /dev/null',
      '@@ -1 +0,0 @@',
      '-hello',
    ],
    0,
    1,
  ),
  section(
    [
      'diff --git a/link.txt b/link.txt',
      'new file mode 120000',
      'index 0000000..4cbb553',
      '--- /dev/null',
      '+++ b/link.txt',
      '@@ -0,0 +1 @@',
      '+target.txt',
      '\\ No newline at end of file',
    ],
    1,
    0,
  ),
]

/*
 * A merged type change joined the two sections as text, and the card kept only the first file the
 * diff library parsed: the deletion, so a file the agent wrote showed as lines removed.
 */
describe('the card of a file whose type changed', () => {
  it('is one change holding the old side’s lines and the new side’s, from a symlink to a file', () => {
    const [item, ...rest] = parseCodeViewItems(mergeFileDiffsByPath(SYMLINK_TO_FILE))

    expect(rest).toEqual([])
    expect(item?.fileDiff).toMatchObject({
      name: 'sym.txt',
      type: 'change',
      prevMode: '120000',
      mode: '100644',
      deletionLines: ['target.txt'],
      additionLines: ['one\n', 'two\n'],
    })
    expect(item?.fileDiff.hunks).toMatchObject([
      { additionCount: 2, deletionCount: 1, noEOFCRDeletions: true, noEOFCRAdditions: false },
    ])
  })

  it('is one change from a file to a symlink, the link’s missing newline on its own side', () => {
    const [item, ...rest] = parseCodeViewItems(mergeFileDiffsByPath(FILE_TO_SYMLINK))

    expect(rest).toEqual([])
    expect(item?.fileDiff).toMatchObject({
      type: 'change',
      prevMode: '100644',
      mode: '120000',
      deletionLines: ['hello\n'],
      additionLines: ['target.txt'],
    })
    expect(item?.fileDiff.hunks).toMatchObject([
      { additionCount: 1, deletionCount: 1, noEOFCRDeletions: false, noEOFCRAdditions: true },
    ])
  })

  it('is a modified row in the navigator, with both sides counted', () => {
    const [merged] = mergeFileDiffsByPath(SYMLINK_TO_FILE)

    expect(merged === undefined ? null : fileChangeStats(merged)).toEqual({
      status: 'modified',
      additions: 2,
      deletions: 1,
    })
  })
})

describe('the card of a file renamed and edited in a Turn', () => {
  // As in the Working tree and Branch tabs: the card is the new path's, Pierre names the old.
  it('is the new path’s card, renamed from the old path', () => {
    const [item, ...rest] = parseCodeViewItems(
      splitUnifiedDiffIntoFileDiffs(RENAMED_AND_EDITED_DIFF),
    )

    expect(rest).toEqual([])
    expect(item?.filePath).toBe('new.txt')
    expect(item?.fileDiff).toMatchObject({
      name: 'new.txt',
      prevName: 'old.txt',
      type: 'rename-changed',
    })
  })
})

/** Real Git output: a binary file deleted under the same folder, also with no --- or +++ line. */
const SPACED_FOLDER_DELETED_BINARY =
  'diff --git a/a b/c/gone.bin b/a b/c/gone.bin\ndeleted file mode 100644\nindex c85d031..0000000\nBinary files a/a b/c/gone.bin and /dev/null differ\n'

/** The title Pierre draws on a card: a diff's name, after its old name for a rename. */
function cardTitle(item: ReturnType<ReturnType<typeof createCodeViewItemDecorator>>[number]) {
  if (item.type === 'file') return item.file.name
  const { name, prevName } = item.fileDiff
  return prevName === undefined ? name : `${prevName} → ${name}`
}

describe('the card title under a folder whose name holds " b/"', () => {
  // Every tab builds its cards here, from its rows. With no --- or +++ line, Pierre reads the
  // name from the ambiguous "diff --git a/X b/Y" line.
  it('is the row’s path, and a rename’s old and new path', () => {
    const rows = splitUnifiedDiffIntoFileDiffs(SPACED_FOLDER_DIFF + SPACED_FOLDER_DELETED_BINARY)
    const items = createCodeViewItemDecorator()(parseCodeViewItems(rows), new Map())

    expect(items.map(cardTitle)).toEqual([
      'a b/c/bin.dat',
      'a b/c/edit.txt',
      'a b/c/gone.bin',
      'a b/c/gone.txt',
      'a b/c/mode.sh',
      'a b/c/move.txt → a b/c/moved.txt',
      'a b/c/new.txt',
    ])
    expect(items.map((item) => item.type)).toEqual([
      'file',
      'diff',
      'file',
      'diff',
      'diff',
      'diff',
      'diff',
    ])
  })
})
