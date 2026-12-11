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
