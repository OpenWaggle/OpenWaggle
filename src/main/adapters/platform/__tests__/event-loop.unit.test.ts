import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextMacrotask } from '../event-loop'

afterEach(() => {
  vi.useRealTimers()
})

describe('platform adapter: event loop', () => {
  // The slicer must still reach the event loop when a test fakes setImmediate (#357).
  it('runs on the next macrotask while a test fakes the timers', async () => {
    vi.useFakeTimers()
    const ran = await new Promise<boolean>((resolve) => {
      nextMacrotask(() => resolve(true))
    })
    expect(ran).toBe(true)
  })

  it('cancels a callback that has not run', async () => {
    const order: string[] = []
    const cancel = nextMacrotask(() => order.push('cancelled'))
    cancel()
    await new Promise<void>((resolve) => {
      nextMacrotask(() => {
        order.push('ran')
        resolve()
      })
    })
    expect(order).toEqual(['ran'])
  })
})
