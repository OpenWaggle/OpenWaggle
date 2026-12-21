import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { broadcastToWindowsMock } = vi.hoisted(() => ({ broadcastToWindowsMock: vi.fn() }))

vi.mock('../../utils/broadcast', () => ({ broadcastToWindows: broadcastToWindowsMock }))

const { reportSessionHostReachability, resetSessionHostReachability, sessionHostConnectionState } =
  await import('../gui-session-host-reachability')

function publishedStates() {
  return broadcastToWindowsMock.mock.calls
    .filter(([channel]) => channel === 'app:session-host-connection-changed')
    .map(([, state]) => state)
}

describe('the window’s Session Host connection state', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: 0 })
    resetSessionHostReachability()
    broadcastToWindowsMock.mockClear()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  /*
   * QA of #663 (D): a killed Host lost the event stream first and the heartbeat at its next beat.
   * When the stream came back first, the state stayed unreachable but moved its `since` to the
   * heartbeat's loss. The notice read a new `since` as a new loss: it hid, then showed again at
   * once (that loss was older than its delay) until the heartbeat came back, a flicker.
   */
  it('keeps the outage’s start while one of two lost sources comes back first', () => {
    reportSessionHostReachability('event-stream', false)
    vi.advanceTimersByTime(3_000)
    reportSessionHostReachability('desktop-heartbeat', false)
    vi.advanceTimersByTime(10_000)

    reportSessionHostReachability('event-stream', true)
    expect(sessionHostConnectionState()).toEqual({ status: 'unreachable', since: 0 })
    vi.advanceTimersByTime(150)
    reportSessionHostReachability('desktop-heartbeat', true)

    expect(publishedStates()).toEqual([
      { status: 'unreachable', since: 0 },
      { status: 'connected' },
    ])
  })

  it('starts a new outage when a source is lost again after the Host was back', () => {
    reportSessionHostReachability('event-stream', false)
    vi.advanceTimersByTime(10_000)
    reportSessionHostReachability('event-stream', true)
    vi.advanceTimersByTime(10_000)

    reportSessionHostReachability('desktop-heartbeat', false)

    expect(publishedStates()).toEqual([
      { status: 'unreachable', since: 0 },
      { status: 'connected' },
      { status: 'unreachable', since: 20_000 },
    ])
  })

  it('stays unreachable from the outage’s start while a source drops again before all came back', () => {
    reportSessionHostReachability('event-stream', false)
    vi.advanceTimersByTime(3_000)
    reportSessionHostReachability('desktop-heartbeat', false)
    vi.advanceTimersByTime(10_000)
    reportSessionHostReachability('event-stream', true)
    vi.advanceTimersByTime(1_000)

    reportSessionHostReachability('event-stream', false)

    expect(sessionHostConnectionState()).toEqual({ status: 'unreachable', since: 0 })
    expect(publishedStates()).toEqual([{ status: 'unreachable', since: 0 }])
  })
})
