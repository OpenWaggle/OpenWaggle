import { describe, expect, it, vi } from 'vitest'
import { HEAD, reply, REPOSITORY, TARGET } from './source-fake-server'
import { pull, sourceDriver } from './source-replies'

/* The detail read after a write is made to throw, as a mapping of an unforeseen reply would. */

const reads = vi.hoisted(() => ({ throwOnDetail: false, throwOnSummary: false }))

vi.mock('../source-driver-reads', async (importOriginal) => {
  const original = await importOriginal<typeof import('../source-driver-reads')>()
  return {
    ...original,
    readDetail: async (...args: Parameters<typeof original.readDetail>) => {
      if (reads.throwOnDetail) throw new TypeError('mapping failed')
      return original.readDetail(...args)
    },
    readSummary: async (...args: Parameters<typeof original.readSummary>) => {
      if (reads.throwOnSummary) throw new TypeError('mapping failed')
      return original.readSummary(...args)
    },
  }
})

describe('TanStack Source after an action', () => {
  // source-driver-create.ts let a throw in `readSummary` after the create reach `withSource`, which
  // answered a request Source had opened as `unknown`.
  it('answers a create Source made as opened when the read after it throws', async () => {
    reads.throwOnSummary = true
    const { driver } = sourceDriver([reply({ number: 8 })])

    const outcome = await driver.create?.(
      { repository: REPOSITORY },
      { headRef: 'feature/thing', baseRef: 'main', title: 'Add it' },
    )

    expect(outcome).toMatchObject({ ok: true, value: { number: 8, state: 'open' } })
    reads.throwOnSummary = false
  })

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
