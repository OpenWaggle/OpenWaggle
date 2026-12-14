import type { GitFileDiff } from '@shared/types/git'
import { describe, expect, it } from 'vitest'
import { fileChangeNote, fileChangeStats } from '../navigator-tree'

const LINE_SEPARATOR = '\u2028'

/** A section of a file whose name holds U+2028, which Git writes as it is under quotePath=false. */
function namedWith(name: string, body: string, additions = 1, deletions = 1) {
  return {
    path: name,
    diff: `diff --git a/${name} b/${name}\n${body}`,
    additions,
    deletions,
  } satisfies GitFileDiff
}

/*
 * Review round 3 of #610 (A-P3b). The mode and gitlink patterns read lines with the multiline
 * flag, whose ^ and $ also match at a CR, U+2028 and U+2029. Git ends lines only at LF, so a
 * name holding U+2028 then "new mode 160000" read as a submodule, and one holding "old mode" as a
 * change of mode. They now start and end a line only at LF.
 */
describe('a file whose name holds a line separator', () => {
  it('is no submodule for a name that reads like a gitlink mode line', () => {
    const name = `odd${LINE_SEPARATOR}new mode 160000${LINE_SEPARATOR}name.txt`
    const file = namedWith(
      name,
      `index 1234567..89abcde 100644\n--- a/${name}\n+++ b/${name}\n@@ -1 +1 @@\n-a\n+b\n`,
    )

    expect(fileChangeNote(file)).toBeNull()
    expect(fileChangeStats(file)).toMatchObject({ additions: 1, deletions: 1 })
  })

  it('is no change of mode for a renamed name that reads like the mode lines', () => {
    const name = `odd${LINE_SEPARATOR}old mode 100644${LINE_SEPARATOR}new mode 100755`
    const file = namedWith(
      name,
      `similarity index 100%\nrename from old.txt\nrename to ${name}\n`,
      0,
      0,
    )

    expect(fileChangeNote(file)).toBeNull()
  })
})

/*
 * Review round 3 of #610 (A-P3c). A file that replaced a submodule is one row whose patch holds
 * both modes (typeChangePatch). It read as a submodule, so the file's lines counted none.
 */
describe('a file that replaced a submodule', () => {
  it('is the file’s change, with its counts', () => {
    const file = {
      path: 'lib',
      additions: 3,
      deletions: 0,
      diff: 'diff --git a/lib b/lib\nold mode 160000\nnew mode 100644\nindex 689b99a..4cb29ea\n--- a/lib\n+++ b/lib\n@@ -1 +1,3 @@\n-Subproject commit 689b99a746eff7ad75320fbd28201c4d5db8f56a\n+one\n+two\n+three\n',
    } satisfies GitFileDiff

    expect(fileChangeNote(file)).toBeNull()
    expect(fileChangeStats(file)).toMatchObject({ additions: 3, deletions: 0 })
  })
})
