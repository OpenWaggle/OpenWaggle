import * as Effect from 'effect/Effect'
import { describe, expect, it, vi } from 'vitest'
import { readBoundedFileRange } from '../workspace-file-handle-reader'

describe('workspace file handle reader', () => {
  it('continues across legal short reads and returns only observed bytes', async () => {
    const source = new TextEncoder().encode('complete text sample')
    const read = vi.fn((buffer: Uint8Array, options: { readonly position: bigint }) =>
      Effect.sync(() => {
        const start = Number(options.position)
        const chunk = source.subarray(start, start + Math.min(buffer.length, 3))
        buffer.set(chunk)
        return chunk.length
      }),
    )

    const result = await Effect.runPromise(readBoundedFileRange({ read }, source.length + 20, 0))

    expect(new TextDecoder().decode(result)).toBe('complete text sample')
    expect(read.mock.calls.length).toBeGreaterThan(1)
    expect(result).toHaveLength(source.length)
  })
})
