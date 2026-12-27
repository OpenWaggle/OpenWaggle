import { describe, expect, it, vi } from 'vitest'
import { HEAD, reply, TARGET } from './source-fake-server'
import { pull, sourceDriver } from './source-replies'

/* The detail read after a write is made to throw, as a mapping of an unforeseen reply would. */

const reads = vi.hoisted(() => ({ throwOnDetail: false }))

vi.mock('../source-driver-reads', async (importOriginal) => {
  const original = await importOriginal<typeof import('../source-driver-reads')>()
  return {
    ...original,
    readDetail: async (...args: Parameters<typeof original.readDetail>) => {
      if (reads.throwOnDetail) throw new TypeError('mapping failed')
      return original.readDetail(...args)
    },
  }
})

describe('TanStack Source after an action', () => {
  // source-driver-actions.ts `detailAfterWrite` let the throw reach `withSource`, which answered a
  // merge Source had made as `unknown`.
  it('answers a merge Source made as done when the detail read after it throws', async () => {
    reads.throwOnDetail = true
    const { driver, requests } = sourceDriver([reply(pull()), reply({ merged: true, sha: HEAD })])

    const outcome = await driver.runAction?.(TARGET, {
      action: 'merge',
      method: 'squash',
      expectedHeadCommit: HEAD,
    })

    expect(outcome).toMatchObject({ ok: true, value: null })
    expect(requests).toHaveLength(2)
  })
})
