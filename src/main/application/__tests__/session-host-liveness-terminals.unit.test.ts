import { afterEach, describe, expect, it, vi } from 'vitest'
import { SessionHostLiveness } from '../session-host-liveness'

/**
 * Terminals the Host keeps through the reattach grace, after the last desktop app left without
 * quitting (ADR 0079): they keep an idle Host running, but a stop or an update drains it anyway,
 * and the drain closes them.
 */
describe('Session Host liveness with terminals in their reattach grace', () => {
  afterEach(() => vi.useRealTimers())

  it('keeps an idle Host running until the grace lets go', async () => {
    vi.useFakeTimers()
    const requestShutdown = vi.fn()
    const liveness = new SessionHostLiveness({ idleGracePeriodMs: 1000, requestShutdown })
    liveness.acquire('client')()
    const releaseTerminals = liveness.acquire('terminal')

    await vi.advanceTimersByTimeAsync(10 * 60 * 1000)
    expect(requestShutdown).not.toHaveBeenCalled()

    releaseTerminals()
    await vi.advanceTimersByTimeAsync(1000)
    expect(requestShutdown).toHaveBeenCalledOnce()
  })

  it.each(['stop', 'upgrade'] as const)('lets a %s drain the Host during the grace', (reason) => {
    const requestShutdown = vi.fn()
    const liveness = new SessionHostLiveness({ idleGracePeriodMs: 1000, requestShutdown })
    liveness.acquire('terminal')

    liveness.requestDrain(reason)

    expect(requestShutdown).toHaveBeenCalledOnce()
  })
})
