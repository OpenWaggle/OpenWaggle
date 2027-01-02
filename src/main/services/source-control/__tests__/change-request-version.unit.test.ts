import { describe, expect, it } from 'vitest'
import { changeRequestVersion } from '../change-request-service-core'
import { row } from './change-request-page-fixtures'
import { REPOSITORY } from './change-request-service-fixtures'

/*
 * The service keeps a summary it already holds when the version is the same, so anything a list row
 * shows that can change without the host moving `updatedAt` must be in it: checks progress
 * (7 of 10 passed, then 8) while the rollup stays pending.
 */

const PENDING = { passed: 7, failed: 0, pending: 3, total: 10 }

describe('changeRequestVersion', () => {
  it('moves when the checks counts move, though the checks state stays pending', () => {
    const before = row(1, REPOSITORY, { checksState: 'pending', checksCounts: PENDING })
    const after = row(1, REPOSITORY, {
      checksState: 'pending',
      checksCounts: { ...PENDING, passed: 8, pending: 2 },
    })
    expect(changeRequestVersion(before)).not.toBe(changeRequestVersion(after))
    expect(changeRequestVersion(before)).toBe(changeRequestVersion({ ...before }))
  })

  it('moves when the counts appear or the comment count changes', () => {
    const bare = row(1, REPOSITORY)
    expect(changeRequestVersion(bare)).not.toBe(
      changeRequestVersion({ ...bare, checksCounts: PENDING }),
    )
    expect(changeRequestVersion({ ...bare, commentCount: 1 })).not.toBe(
      changeRequestVersion({ ...bare, commentCount: 2 }),
    )
    expect(changeRequestVersion({ ...bare, commentCount: 0 })).not.toBe(changeRequestVersion(bare))
  })

  it('is null without an update time', () => {
    expect(changeRequestVersion({ ...row(1, REPOSITORY), updatedAt: null })).toBeNull()
  })
})
