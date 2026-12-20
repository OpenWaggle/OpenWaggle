import { describe, expect, it, vi } from 'vitest'
import { MemoryProviderError } from '../../../ports/memory-provider'
import { testComb, testNote } from './comb-test-support'

const losses = vi.hoisted(() => ({ count: 0 }))
vi.mock('../../mcp/process-file-lock', async (importOriginal) => {
  const { withLostProcessFileLocks } = await import('../../../test-support/lost-process-file-lock')
  return withLostProcessFileLocks(await importOriginal(), losses)
})

describe('a Comb change whose write lock was lost', () => {
  it('fails, saying the change may be lost', async () => {
    const { save } = await testComb()
    losses.count = 1

    const failure = await save(testNote()).catch((error: unknown) => error)

    expect(failure).toBeInstanceOf(MemoryProviderError)
    expect(failure).toMatchObject({ reason: 'unavailable' })
    expect(String(failure)).toContain('may be lost')
  })
})
