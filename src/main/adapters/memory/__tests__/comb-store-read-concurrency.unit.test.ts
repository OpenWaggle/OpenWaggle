import * as Effect from 'effect/Effect'
import { describe, expect, it, vi } from 'vitest'
import { PERSONAL_NOTES } from '../../../domain/memory/note'
import { testComb, testNote } from './comb-test-support'

const reads = vi.hoisted(() => ({ counting: false, inFlight: 0, most: 0, total: 0 }))

vi.mock('../comb-store-files', async (importOriginal) => {
  const original = await importOriginal<typeof import('../comb-store-files')>()
  return {
    ...original,
    readStoreFile: async (root: string, name: string) => {
      if (!reads.counting || name === 'index.md' || name === 'log.md') {
        return original.readStoreFile(root, name)
      }
      reads.inFlight += 1
      reads.total += 1
      reads.most = Math.max(reads.most, reads.inFlight)
      try {
        await new Promise((resolve) => setTimeout(resolve, 1))
        return await original.readStoreFile(root, name)
      } finally {
        reads.inFlight -= 1
      }
    },
  }
})

describe('Comb note reads', () => {
  it('opens at most 32 note files at once and still lists every note', async () => {
    const { provider, save } = await testComb()
    for (let index = 0; index < 80; index += 1) {
      await save(testNote({ text: `Note ${String(index)}.` }))
    }

    reads.counting = true
    const listed = await Effect.runPromise(provider.list({ scope: PERSONAL_NOTES, expiry: 'all' }))
    reads.counting = false

    expect(listed.notes).toHaveLength(80)
    expect(reads.total).toBe(80)
    expect(reads.most).toBe(32)
  })
})
