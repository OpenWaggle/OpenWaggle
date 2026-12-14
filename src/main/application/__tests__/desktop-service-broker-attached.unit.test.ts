import { DESKTOP_SERVICE_LIMITS } from '@shared/types/desktop-service'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { brokerHarness } from './desktop-service-broker.test-harness'

const cleanups: (() => void)[] = []
function harness() {
  const instance = brokerHarness()
  cleanups.push(() => instance.broker.close())
  return instance
}
afterEach(() => {
  for (const close of cleanups.splice(0)) close()
  vi.useRealTimers()
})

describe('whether a desktop app is connected to the broker', () => {
  it('is connected only from readiness until the lease lapses', async () => {
    vi.useFakeTimers()
    const instance = harness()
    expect(instance.broker.desktopAttached()).toBe(false)

    const registered = await instance.register()
    expect(instance.broker.desktopAttached()).toBe(false)
    await instance.ready(registered.leaseId)
    expect(instance.broker.desktopAttached()).toBe(true)

    vi.advanceTimersByTime(DESKTOP_SERVICE_LIMITS.leaseTimeoutMs + 1)
    expect(instance.broker.desktopAttached()).toBe(false)
  })

  it('is not connected once the broker closes', async () => {
    const instance = harness()
    await instance.connect()
    instance.broker.close()
    expect(instance.broker.desktopAttached()).toBe(false)
  })
})
