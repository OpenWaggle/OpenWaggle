import { describe, expect, it } from 'vitest'
import { hotModuleLifetime } from '../hot-module-lifetime'

describe('hotModuleLifetime', () => {
  it("aborts the previous run's lifetime when the module runs again with the same hot data", () => {
    const hotData = {}
    const first = hotModuleLifetime(hotData)
    expect(first.aborted).toBe(false)

    const second = hotModuleLifetime(hotData)

    expect(first.aborted).toBe(true)
    expect(second.aborted).toBe(false)
  })

  it("leaves another module's lifetime alone", () => {
    const mine = hotModuleLifetime({})
    hotModuleLifetime({})
    expect(mine.aborted).toBe(false)
  })

  it('never aborts outside the dev server', () => {
    expect(hotModuleLifetime(undefined).aborted).toBe(false)
  })
})
