import { setImmediate } from 'node:timers/promises'
import { describe, expect, it, vi } from 'vitest'
import { tryGetSessionHostEventRuntime } from '../../session-host/session-host-events'
import { installSessionHostTestRuntime } from '../session-host-test-runtime'

/**
 * PR #580: a test that ended while its Runs still ran disposed its Host under them, and their
 * failure drained the next test's Host, whose first Run was refused with `host_draining`.
 */
describe('a test Session Host', () => {
  it('stops once the work it holds has ended, refusing new work meanwhile', async () => {
    const host = await installSessionHostTestRuntime()
    const releaseRun = host.liveness.acquire('run')
    const dispose = vi.fn(() => Promise.resolve())

    const stopped = host.stop(dispose)
    await setImmediate()

    expect(dispose).not.toHaveBeenCalled()
    expect(() => host.liveness.acquire('run')).toThrow('no longer accepting new work')
    expect(tryGetSessionHostEventRuntime()?.liveness).toBe(host.liveness)
    releaseRun()
    await stopped
    expect(dispose).toHaveBeenCalledOnce()
    expect(tryGetSessionHostEventRuntime()).toBeNull()
  })

  it('names the work still holding it at the deadline, and is torn down all the same', async () => {
    const host = await installSessionHostTestRuntime()
    const releaseWait = host.liveness.acquire('wait')
    const dispose = vi.fn(() => Promise.resolve())

    await expect(host.stop(dispose, 10)).rejects.toThrow(
      'The Session Host still held 1 wait 10 ms after the test asked it to stop.',
    )

    expect(dispose).toHaveBeenCalledOnce()
    expect(tryGetSessionHostEventRuntime()).toBeNull()
    releaseWait()
  })
})
