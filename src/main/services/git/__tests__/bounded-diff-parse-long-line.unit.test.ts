import { describe, expect, it } from 'vitest'
import {
  createBoundedDiffParser,
  createDiffBudget,
  WORKING_TREE_DIFF_BUDGET,
  WORKING_TREE_DIFF_HEADER_BUDGET,
} from '../bounded-diff-parse'

const MEBIBYTE = 1024 * 1024
/** What a text converter printed with no newline: past every size check Git makes. */
const LINE_BYTES = 64 * MEBIBYTE
const CHUNK_BYTES = 64 * 1024
/** Kept content is at most the 8 Mi-unit budget (8 MiB of one-byte characters) and a chunk. */
const HEAP_GROWTH_BOUND = 24 * MEBIBYTE
/** Linear work over 64 MiB, with room for a loaded machine and the garbage collections. */
const TIME_BOUND_MS = 5_000
const TEST_TIMEOUT_MS = 60_000

/** The heap in use once garbage is collected. The unit tier runs on Bun. */
function heapInUse() {
  const bun: unknown = Reflect.get(globalThis, 'Bun')
  const gc = typeof bun === 'object' && bun !== null ? Reflect.get(bun, 'gc') : undefined
  if (typeof gc !== 'function') throw new Error('Bun.gc is needed to measure the heap.')
  Reflect.apply(gc, bun, [true])
  return process.memoryUsage().heapUsed
}

describe('a converted line longer than the diff may hold', () => {
  it(
    'is counted and dropped as it streams, and the next file is still read',
    { timeout: TEST_TIMEOUT_MS },
    () => {
      const parser = createBoundedDiffParser(
        createDiffBudget(WORKING_TREE_DIFF_BUDGET, WORKING_TREE_DIFF_HEADER_BUDGET),
      )
      const chunk = Buffer.alloc(CHUNK_BYTES, 'x')
      const before = heapInUse()
      const startedAt = performance.now()
      parser.push(
        Buffer.from('diff --git a/a.dat b/a.dat\n--- a/a.dat\n+++ b/a.dat\n@@ -1 +1 @@\n-a\n+'),
      )
      let peak = 0
      for (let sent = 0; sent < LINE_BYTES; sent += CHUNK_BYTES) {
        parser.push(chunk)
        if (sent % (16 * MEBIBYTE) === 0) peak = Math.max(peak, heapInUse() - before)
      }
      parser.push(
        Buffer.from(
          '\ndiff --git a/b.txt b/b.txt\n--- a/b.txt\n+++ b/b.txt\n@@ -1 +1 @@\n-b\n+c\n',
        ),
      )
      const files = parser.end()
      const elapsed = performance.now() - startedAt

      expect(files).toEqual([
        expect.objectContaining({
          path: 'a.dat',
          omitted: 'too-large',
          additions: 1,
          deletions: 1,
        }),
        expect.objectContaining({ path: 'b.txt', additions: 1, deletions: 1 }),
      ])
      expect(files[1]?.diff).toContain('\n-b\n+c\n')
      expect(peak).toBeLessThan(HEAP_GROWTH_BOUND)
      expect(elapsed).toBeLessThan(TIME_BOUND_MS)
    },
  )

  it('still reads header lines split across chunks once the content is spent', () => {
    const parser = createBoundedDiffParser(createDiffBudget(0, WORKING_TREE_DIFF_HEADER_BUDGET))
    const text = ['a.txt', 'b.txt']
      .map(
        (file) =>
          `diff --git a/${file} b/${file}\n--- a/${file}\n+++ b/${file}\n@@ -1 +1 @@\n-a\n+b\n`,
      )
      .join('')
    const bytes = Buffer.from(text)
    for (let start = 0; start < bytes.length; start += 3) {
      parser.push(bytes.subarray(start, start + 3))
    }

    expect(parser.end().map((file) => [file.path, file.omitted, file.additions])).toEqual([
      ['a.txt', 'too-large', 1],
      ['b.txt', 'too-large', 1],
    ])
  })
})
