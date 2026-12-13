import { describe, expect, it } from 'vitest'
import { createBoundedDiffParser, createDiffBudget, diffHeaderPath } from '../bounded-diff-parse'

function patch(file: string, lines: readonly string[]) {
  return [
    `diff --git a/${file} b/${file}`,
    'new file mode 100644',
    '--- /dev/null',
    `+++ b/${file}`,
    `@@ -0,0 +1,${String(lines.length)} @@`,
    ...lines.map((line) => `+${line}`),
  ].join('\n')
}

const LARGE_HEADER_BUDGET = 1_000_000

/** Feeds `text` in pieces as small as `size` bytes, the way a pipe can hand it over. */
function parse(text: string, budget: number, size = 7) {
  const parser = createBoundedDiffParser(createDiffBudget(budget, LARGE_HEADER_BUDGET))
  const bytes = Buffer.from(text)
  for (let start = 0; start < bytes.length; start += size) {
    parser.push(bytes.subarray(start, start + size))
  }
  return parser.end()
}

describe('createBoundedDiffParser', () => {
  it('splits a diff into files with their counts, whatever the pieces', async () => {
    const text = `${patch('a.txt', ['é one', 'two'])}\n${patch('b.txt', ['three'])}\n`

    const files = parse(text, 1_000)

    expect(files.map(({ path, additions, deletions }) => [path, additions, deletions])).toEqual([
      ['a.txt', 2, 0],
      ['b.txt', 1, 0],
    ])
    expect(files[0]?.diff).toBe(`${patch('a.txt', ['é one', 'two'])}\n`)
    expect(files[0]?.omitted).toBeUndefined()
  })

  it('keeps only the header of a file past the budget, and the files after it that fit', () => {
    const big = patch(
      'big.txt',
      Array.from({ length: 50 }, () => 'x'.repeat(20)),
    )
    const small = patch('small.txt', ['fits'])

    const files = parse(`${big}\n${small}\n`, 200)

    expect(files[0]).toMatchObject({ path: 'big.txt', omitted: 'too-large', additions: 50 })
    expect(files[0]?.diff).toBe(
      'diff --git a/big.txt b/big.txt\nnew file mode 100644\n--- /dev/null\n+++ b/big.txt\n',
    )
    expect(files[1]).toMatchObject({ path: 'small.txt', additions: 1 })
    expect(files[1]?.omitted).toBeUndefined()
  })

  it('marks a file Git calls binary', () => {
    const text =
      'diff --git a/x.png b/x.png\nnew file mode 100644\nindex 0000000..1111111\nBinary files /dev/null and b/x.png differ\n'

    expect(parse(text, 1_000)).toMatchObject([{ path: 'x.png', omitted: 'binary', additions: 0 }])
  })

  it('reads a quoted path, octal bytes and escapes included', () => {
    expect(diffHeaderPath('diff --git "a/new\\nline.txt" "b/new\\nline.txt"')).toBe('new\nline.txt')
    expect(diffHeaderPath('diff --git "a/caf\\303\\251" "b/caf\\303\\251"')).toBe('café')
    expect(diffHeaderPath('diff --git a/with space.txt b/with space.txt')).toBe('with space.txt')
    // A name that is not UTF-8 (Linux allows it; macOS file systems refuse to create one).
    expect(diffHeaderPath('diff --git "a/latin1-\\351.txt" "b/latin1-\\351.txt"')).toBe(
      'latin1-\uFFFD.txt',
    )
  })

  it('names a file whose path contains " b/" by the second half of the header', () => {
    expect(diffHeaderPath('diff --git a/Plan b/notes.md b/Plan b/notes.md')).toBe('Plan b/notes.md')
    expect(diffHeaderPath('diff --git "a/Plan b/\\tx" "b/Plan b/\\tx"')).toBe('Plan b/\tx')
  })

  it('names a renamed or copied file by its "rename to" or "copy to" line', () => {
    const renamed = [
      'diff --git a/Plan b/old.txt b/new b/name.txt',
      'similarity index 100%',
      'rename from Plan b/old.txt',
      'rename to new b/name.txt',
      '',
    ].join('\n')
    const quoted = [
      'diff --git "a/old\\tname" "b/new\\tname"',
      'similarity index 100%',
      'rename from "old\\tname"',
      'rename to "new\\tname"',
      '',
    ].join('\n')
    const copied = [
      'diff --git a/x b/y z',
      'similarity index 100%',
      'copy from x',
      'copy to y z',
      '',
    ].join('\n')

    expect(parse(`${renamed}${quoted}${copied}`, 1_000).map((file) => file.path)).toEqual([
      'new b/name.txt',
      'new\tname',
      'y z',
    ])
  })

  it('counts headers against their own budget and says when it is spent', () => {
    const budget = createDiffBudget(1_000, 200)
    const parser = createBoundedDiffParser(budget)
    parser.push(Buffer.from(`${patch('a.txt', ['one'])}\n`))
    parser.end()
    expect(budget.overflowed).toBe(false)

    const more = createBoundedDiffParser(budget)
    more.push(Buffer.from(`${patch('b.txt', ['two'])}\n${patch('c.txt', ['three'])}\n`))
    more.end()
    expect(budget.overflowed).toBe(true)
  })
})
