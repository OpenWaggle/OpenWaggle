import { mkdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { GitFileDiff } from '@shared/types/git'
import {
  parseTurnDiffFilesFromUnifiedDiff,
  splitUnifiedDiffIntoFileDiffs,
} from '@shared/utils/turn-diff-parse'
import { describe, expect, it } from 'vitest'
import {
  createRepositoryWithWorktree,
  git,
} from '../../../../services/git/__tests__/commit.test-harness'

const REAL_GIT_TEST_TIMEOUT_MS = 60_000

/** Each row's path, counts and omission, as the Turns tab and the chat's card read them. */
function rows(files: readonly GitFileDiff[]) {
  return files.map((file) => [file.path, file.additions, file.deletions, file.omitted])
}

const SYMLINK_MODE = '120000'
const FILE_MODE = '100644'

/**
 * Stages `name` as a blob of `mode` holding `text`, through the index alone: a symlink, a name
 * with a tab and a mode change then need no filesystem support, so the test runs on every system.
 */
async function stage(repository: string, mode: string, name: string, text: string) {
  const source = path.join(repository, '.git', 'blob-source')
  await writeFile(source, text)
  const blob = (await git(repository, ['hash-object', '-w', source])).trim()
  await git(repository, ['update-index', '--add', '--cacheinfo', `${mode},${blob},${name}`])
}

/**
 * Two commits a Turn compares, holding every kind of section: an edit, files under folders named
 * a/ and b/, a new file, a deletion, a mode change, a symlink, a gitlink, renames, a binary file,
 * a name holding " b/" and a name Git C-quotes.
 */
async function turnCommits() {
  const { repository } = await createRepositoryWithWorktree()
  const at = (name: string) => path.join(repository, name)
  for (const folder of ['a', 'b', 'x b', 'lib']) await mkdir(at(folder))
  const files: Record<string, string> = {
    'edit.txt': 'e\n',
    'a/ina.txt': 'in a\n',
    'b/inb.txt': 'in b\n',
    'gone.txt': 'gone\n',
    'mode.sh': 'm\n',
    'ren.txt': 'r1\nr2\nr3\nr4\n',
    'pure.txt': 'p\n',
    'x b/sp.txt': 'sp\n',
  }
  for (const [name, text] of Object.entries(files)) await writeFile(at(name), text)
  await writeFile(at('bin.dat'), Buffer.from([0x62, 0, 1]))
  await writeFile(at('empty'), '')
  await git(at('lib'), ['init', '--initial-branch=main'])
  const identity = ['-c', 'user.name=OpenWaggle Test', '-c', 'user.email=test@openwaggle.local']
  await git(at('lib'), [...identity, 'commit', '--allow-empty', '-m', 'one'])
  await git(repository, ['add', '--all'])
  await stage(repository, SYMLINK_MODE, 'link', 'edit.txt')
  await stage(repository, FILE_MODE, 'tab\tq.txt', 'q\n')
  await git(repository, ['commit', '-m', 'Before the Turn'])
  const from = (await git(repository, ['rev-parse', 'HEAD'])).trim()

  for (const [name, text] of Object.entries(files)) await writeFile(at(name), text.toUpperCase())
  await rm(at('gone.txt'))
  await writeFile(at('mode.sh'), 'm\n')
  await git(repository, ['mv', 'ren.txt', 'renamed.txt'])
  await writeFile(at('renamed.txt'), 'r1\nr2\nr3\nR4\n')
  await git(repository, ['mv', 'pure.txt', 'pured.txt'])
  await writeFile(at('pured.txt'), 'p\n')
  await rm(at('empty'))
  await writeFile(at('bin.dat'), Buffer.from([0x62, 0, 2]))
  await writeFile(at('new.txt'), 'new\n')
  await writeFile(at('b/newb.txt'), 'nb\n')
  await git(at('lib'), [...identity, 'commit', '--allow-empty', '-m', 'two'])
  await git(repository, ['add', '--all'])
  await git(repository, ['update-index', '--chmod=+x', 'mode.sh'])
  await stage(repository, SYMLINK_MODE, 'link', 'gone.txt')
  await stage(repository, SYMLINK_MODE, 'empty', 'edit.txt')
  await stage(repository, FILE_MODE, 'tab\tq.txt', 'Q\n')
  await git(repository, ['commit', '-m', 'The Turn'])
  return { repository, from, to: (await git(repository, ['rev-parse', 'HEAD'])).trim() }
}

/** A Turn's patch as builds before the pinned prefixes stored it, under `config`. */
function storedTurnPatch(turn: Awaited<ReturnType<typeof turnCommits>>, config: readonly string[]) {
  const command = [
    '-c',
    'core.quotePath=false',
    'diff',
    '--patch',
    '--find-renames',
    '--no-ext-diff',
  ]
  return git(turn.repository, [...config, ...command, turn.from, turn.to, '--', ':/'])
}

/*
 * A Turn recorded under diff.noprefix, before the prefixes were pinned, lost most of its rows:
 * its paths were read after an a/ or b/ it did not have, so b/inb.txt read inb.txt.
 */
describe(
  "a Turn's stored patch in each form Git wrote it",
  { timeout: REAL_GIT_TEST_TIMEOUT_MS },
  () => {
    it('gives every section its row, named by its real path, without prefixes as with them', async () => {
      const turn = await turnCommits()
      const prefixed = await storedTurnPatch(turn, [])
      const bare = await storedTurnPatch(turn, ['-c', 'diff.noprefix=true'])
      const mnemonic = await storedTurnPatch(turn, ['-c', 'diff.mnemonicPrefix=true'])
      const expected = [
        ['a/ina.txt', 1, 1, undefined],
        ['b/inb.txt', 1, 1, undefined],
        ['b/newb.txt', 1, 0, undefined],
        ['bin.dat', 0, 0, 'binary'],
        ['edit.txt', 1, 1, undefined],
        ['empty', 1, 0, undefined],
        ['gone.txt', 0, 1, undefined],
        // A submodule's "Subproject commit" lines are no lines of a file.
        ['lib', 0, 0, undefined],
        ['link', 1, 1, undefined],
        ['mode.sh', 0, 0, undefined],
        ['new.txt', 1, 0, undefined],
        ['pured.txt', 0, 0, undefined],
        ['renamed.txt', 1, 1, undefined],
        ['tab\tq.txt', 1, 1, undefined],
        ['x b/sp.txt', 1, 1, undefined],
      ]

      expect(rows(splitUnifiedDiffIntoFileDiffs(prefixed))).toEqual(expected)
      expect(rows(splitUnifiedDiffIntoFileDiffs(bare))).toEqual(expected)
      // An empty file a symlink replaced is one card holding both sides, its file lines as written.
      const card = (patch: string) =>
        splitUnifiedDiffIntoFileDiffs(patch).find((file) => file.path === 'empty')?.diff
      expect(card(prefixed)).toContain('\n--- a/empty\n+++ b/empty\n@@ -0,0 +1 @@\n+edit.txt')
      expect(card(bare)).toContain('\n--- empty\n+++ empty\n@@ -0,0 +1 @@\n+edit.txt')
      // Two commits keep a/ and b/ under diff.mnemonicPrefix: Git writes the same patch.
      expect(mnemonic).toBe(prefixed)
      const summaries = (patch: string) =>
        parseTurnDiffFilesFromUnifiedDiff(patch).map((file) => [
          file.path,
          file.additions,
          file.deletions,
        ])
      expect(summaries(bare)).toEqual(summaries(prefixed))
      expect(summaries(prefixed)).toEqual(
        expected.map(([name, added, removed]) => [name, added, removed]),
      )
    })
  },
)
