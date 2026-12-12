import { describe, expect, it } from 'vitest'
import { buildChangedFiles, parseNumstat, parsePorcelain } from '../status-parse'

const CONTROL_CHARACTER_PATHS = ['line\nbreak.txt', 'tab\tname.txt', 'back\\slash.txt'] as const

describe('NUL-delimited Git status parsing', () => {
  it('preserves control characters and backslashes in porcelain paths', () => {
    const porcelain = CONTROL_CHARACTER_PATHS.map((filePath) => ` M ${filePath}\0`).join('')

    expect(parsePorcelain(porcelain).map((entry) => entry.path)).toEqual(CONTROL_CHARACTER_PATHS)
  })

  /*
   * Git's letter T is a type change (file to symlink or back), which the panel draws as one
   * modification with the badge M; Status named it unknown.
   */
  it('names a staged or unstaged type change modified', () => {
    expect(
      parsePorcelain('T  staged.txt\0 T unstaged.txt\0TM both.txt\0').map((entry) => [
        entry.path,
        entry.status,
        entry.staged,
        entry.unstaged,
      ]),
    ).toEqual([
      ['staged.txt', 'modified', true, false],
      ['unstaged.txt', 'modified', false, true],
      ['both.txt', 'modified', true, true],
    ])
  })

  it('reads both exact paths from a NUL-delimited rename', () => {
    const target = 'new\tname\\file.txt'
    const source = 'old\nname\\file.txt'

    expect(parsePorcelain(`R  ${target}\0${source}\0`)).toEqual([
      {
        path: target,
        status: 'renamed',
        staged: true,
        unstaged: false,
        renamedFrom: source,
      },
    ])
  })

  it('matches NUL-delimited numstat records to their exact paths', () => {
    const [newlinePath, tabPath, backslashPath] = CONTROL_CHARACTER_PATHS
    const porcelain = parsePorcelain(
      CONTROL_CHARACTER_PATHS.map((filePath) => ` M ${filePath}\0`).join(''),
    )
    const numstat = parseNumstat(
      `2\t1\t${newlinePath}\0` + `3\t2\t${tabPath}\0` + `4\t3\t${backslashPath}\0`,
    )

    expect(buildChangedFiles(porcelain, numstat)).toEqual([
      {
        path: backslashPath,
        status: 'modified',
        staged: false,
        unstaged: true,
        additions: 4,
        deletions: 3,
      },
      {
        path: newlinePath,
        status: 'modified',
        staged: false,
        unstaged: true,
        additions: 2,
        deletions: 1,
      },
      {
        path: tabPath,
        status: 'modified',
        staged: false,
        unstaged: true,
        additions: 3,
        deletions: 2,
      },
    ])
  })

  it('uses the destination record for a NUL-delimited rename numstat', () => {
    const source = 'old\nname.txt'
    const target = 'new\tname.txt'

    expect(parseNumstat(`5\t2\t\0${source}\0${target}\0`)).toEqual(
      new Map([[target, { additions: 5, deletions: 2 }]]),
    )
  })

  /*
   * Review round 3 of #610 (A-P2b): `--raw` comes first, a record of modes and then the path, or
   * two for a rename. A gitlink (mode 160000 on every side it has) counts 0 0, where Git's numstat
   * counts its two "Subproject commit" lines; a type change between a submodule and a file counts
   * the file side's lines (A-P3c), and a rename before them does not shift which path is which.
   */
  it('counts no lines for a submodule from the raw records, and reads the rest as before', () => {
    const raw = [
      ':100644 100644 587be6b b77b4eb R050\0f\0g\0',
      ':160000 160000 8499695 0000000 M\0lib\0',
      ':000000 160000 0000000 1234567 A\0vendor/dep\0',
      ':160000 100644 8499695 1234567 T\0was-a-submodule\0',
      ':100644 160000 1234567 8499695 T\0now-a-submodule\0',
    ].join('')
    const counts =
      '1\t0\t\0f\0g\0' +
      '1\t1\tlib\0' +
      '1\t0\tvendor/dep\0' +
      '3\t1\twas-a-submodule\0' +
      '1\t2\tnow-a-submodule\0'

    expect(Object.fromEntries(parseNumstat(raw + counts))).toEqual({
      g: { additions: 1, deletions: 0 },
      lib: { additions: 0, deletions: 0 },
      'vendor/dep': { additions: 0, deletions: 0 },
      // A type change counts the file side's lines, not the submodule side's one line.
      'was-a-submodule': { additions: 3, deletions: 0 },
      'now-a-submodule': { additions: 0, deletions: 2 },
    })
  })
})
