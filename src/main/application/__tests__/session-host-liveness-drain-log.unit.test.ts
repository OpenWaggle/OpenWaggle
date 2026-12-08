import { describe, expect, it, vi } from 'vitest'
import { SessionHostLiveness } from '../session-host-liveness'
import type { SessionHostDrainObservation } from '../session-host-liveness-kinds'

function observedLiveness() {
  const requestShutdown = vi.fn()
  const observations: SessionHostDrainObservation[] = []
  const liveness = new SessionHostLiveness({
    idleGracePeriodMs: 1000,
    requestShutdown,
    observeDrain: (observation) => observations.push(observation),
  })
  return { liveness, requestShutdown, observations }
}

describe('Session Host drain observations', () => {
  it('reports each stop request with what holds the Host, then the stop once it is free', () => {
    const { liveness, requestShutdown, observations } = observedLiveness()
    liveness.acquire('client')
    const releaseRun = liveness.acquire('run')

    liveness.requestDrain('stop')
    liveness.requestDrain('stop', { deadlineMs: 5_000 })
    expect(requestShutdown).not.toHaveBeenCalled()
    releaseRun()

    expect(requestShutdown).toHaveBeenCalledOnce()
    const holds = [
      { kind: 'client', count: 1 },
      { kind: 'run', count: 1 },
    ]
    expect(observations).toEqual([
      { step: 'requested', reason: 'stop', deadlineMs: null, holds },
      { step: 'requested', reason: 'stop', deadlineMs: 5_000, holds },
      { step: 'stopping', reason: 'stop', holds: [{ kind: 'client', count: 1 }] },
    ])
  })

  it.each(['operation', 'terminal'] as const)(
    'stops a draining Host once its last %s hold is released, without another request',
    (kind) => {
      const { liveness, requestShutdown } = observedLiveness()
      const releaseRun = liveness.acquire('run')
      const release = liveness.acquire(kind)
      liveness.requestDrain('stop')
      releaseRun()
      release()

      expect(requestShutdown).toHaveBeenCalledOnce()
    },
  )

  it('keeps the drain going when its observer throws', () => {
    const requestShutdown = vi.fn()
    const liveness = new SessionHostLiveness({
      idleGracePeriodMs: 1000,
      requestShutdown,
      observeDrain: () => {
        throw new Error('log failed')
      },
    })

    liveness.requestDrain('stop')

    expect(requestShutdown).toHaveBeenCalledOnce()
  })
})
