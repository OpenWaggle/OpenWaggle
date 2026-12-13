import { appendFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { git } from './commit.test-harness'
import {
  breakFilter,
  counts,
  repositoryWithFilterFiles,
  treeAgreeingWithStatus,
  writePast,
} from './failed-filter.test-harness'

const REAL_GIT_TEST_TIMEOUT_MS = 60_000

/*
 * The retry leaves out a failed filter's files with one `glob` exclusion each. Its text must match
 * that file's name alone: whatever the name holds, and whatever other changed paths are named.
 */
describe(
  'an exclusion of a failed filter file matches its name alone',
  { timeout: REAL_GIT_TEST_TIMEOUT_MS },
  () => {
    /*
     * The exclusion escapes the name's last character. Split by UTF-16 unit, an emoji's two
     * surrogates were split by the backslash, each half reached Git as U+FFFD and the exclusion
     * matched nothing, so the retry failed as the first run had.
     */
    it('leaves out a filter file whose name ends in an emoji', async () => {
      const repository = await repositoryWithFilterFiles({
        'assets/logo😀': 'logo\n',
        'other.txt': 'one\n',
      })
      await writePast(repository, '.gitattributes', 'assets/** filter=broken\n')
      await git(repository, ['add', '.gitattributes'])
      await git(repository, ['commit', '-m', 'Filter the assets'])
      await breakFilter(repository)
      await appendFile(path.join(repository, 'assets/logo😀'), 'changed\n')
      await appendFile(path.join(repository, 'other.txt'), 'two\n')

      const { diff, omitted } = await treeAgreeingWithStatus(repository)

      expect(counts(diff.files)).toEqual(['assets/logo😀 +0 -0', 'other.txt +1 -0'])
      expect(omitted('assets/logo😀')).toBe('unreadable')
    })

    /*
     * Git compares a pathspec's text with each path before it matches it as a pattern, so the
     * exclusion `data.bi\\n` also left out a changed file literally named `data.bi\\n`.
     */
    // No name has a backslash on Windows.
    it.skipIf(process.platform === 'win32')(
      'keeps a changed file named as the exclusion of a filter file reads',
      async () => {
        const twin = 'data.bi\\n'
        const repository = await repositoryWithFilterFiles({ 'data.bin': 'data\n', [twin]: 'a\n' })
        await breakFilter(repository)
        await appendFile(path.join(repository, 'data.bin'), 'changed\n')
        await appendFile(path.join(repository, twin), 'b\n')

        const { diff, omitted } = await treeAgreeingWithStatus(repository)

        expect(counts(diff.files)).toEqual(['data.bi\\n +1 -0', 'data.bin +0 -0'])
        expect([omitted('data.bin'), omitted(twin)]).toEqual(['unreadable', null])
      },
    )

    /*
     * Git's literal comparison also takes the pattern's text as a folder, so the exclusion
     * `data.bi\\n` left out a changed file under a folder of that name. No such name on Windows.
     */
    it.skipIf(process.platform === 'win32')(
      'keeps a changed file under a folder named as the exclusion of a filter file',
      async () => {
        const inner = 'data.bi\\n/inner.txt'
        const repository = await repositoryWithFilterFiles({ 'data.bin': 'data\n', [inner]: 'a\n' })
        await breakFilter(repository)
        await appendFile(path.join(repository, 'data.bin'), 'changed\n')
        await appendFile(path.join(repository, inner), 'b\n')

        const { diff, omitted } = await treeAgreeingWithStatus(repository)

        expect(counts(diff.files)).toEqual(['data.bi\\n/inner.txt +1 -0', 'data.bin +0 -0'])
        expect([omitted('data.bin'), omitted(inner)]).toEqual(['unreadable', null])
      },
    )

    /*
     * A name of glob characters only had no code point left to escape, so no exclusion was made
     * and the list failed. Its escaped form alone (`\\*`) leaves out exactly that file.
     */
    it.skipIf(process.platform === 'win32')(
      'leaves out a filter file whose name is a glob character',
      async () => {
        const repository = await repositoryWithFilterFiles({ '*': 'a\n', '*x': 'b\n', 'a*': 'c\n' })
        await writePast(repository, '.gitattributes', '[*] filter=broken\n')
        await git(repository, ['add', '.gitattributes'])
        await git(repository, ['commit', '-m', 'Filter the star'])
        await breakFilter(repository)
        for (const name of ['*', '*x', 'a*']) {
          await appendFile(path.join(repository, name), 'more\n')
        }

        const { diff, omitted } = await treeAgreeingWithStatus(repository)

        expect(counts(diff.files)).toEqual(['* +0 -0', '*x +1 -0', 'a* +1 -0'])
        expect(omitted('*')).toBe('unreadable')
      },
    )
  },
)
