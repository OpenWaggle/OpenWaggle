import { describe, expect, it } from 'vitest'
import { createBoundedDiffParser, diffHeaderPath } from '../bounded-diff-parse'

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

/** Feeds `text` in pieces as small as `size` bytes, the way a pipe can hand it over. */
function parse(text: string, budget: number, size = 7) {
  const parser = createBoundedDiffParser(budget)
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
})
