import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChangeRequestChange } from '../change-request-service-changes'
import { fakeDriver, REPOSITORY, serviceWith } from './change-request-service-fixtures'

const REQUEST = { repository: { ...REPOSITORY, provider: 'tanstack-source' as const }, number: 7 }
const HOLD_MS = 150_000

function liveDriver() {
  const stops: (() => void)[] = []
  const hostEvents: (() => void)[] = []
  const subscribeEvents = vi.fn((_target: unknown, onChange: () => void) => {
    hostEvents.push(onChange)
    const stop = vi.fn()
    stops.push(stop)
    return stop
  })
  const driver = fakeDriver({ id: 'tanstack-source', subscribeEvents }, { liveEvents: true })
  return { driver, subscribeEvents, stops, hostEvents }
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe("holding a request's live events open", () => {
  it('opens one stream for a request and keeps it while the holds are renewed', () => {
    const live = liveDriver()
    const { service } = serviceWith([live.driver])

    service.holdLiveEvents(REQUEST, HOLD_MS)
    vi.advanceTimersByTime(HOLD_MS - 1)
    service.holdLiveEvents(REQUEST, HOLD_MS)
    vi.advanceTimersByTime(HOLD_MS - 1)

    expect(live.subscribeEvents).toHaveBeenCalledOnce()
    expect(live.stops[0]).not.toHaveBeenCalled()

    vi.advanceTimersByTime(1)
    expect(live.stops[0]).toHaveBeenCalledOnce()
  })

  it('tells every follower at once when the host says the request changed', () => {
    const live = liveDriver()
    const { service } = serviceWith([live.driver])
    const changes: ChangeRequestChange[] = []
    service.onAnyChange((change) => changes.push(change))

    service.holdLiveEvents(REQUEST, HOLD_MS)
    live.hostEvents[0]?.()

    expect(changes).toEqual([{ ...REQUEST, reason: 'host-event' }])
  })

  it('opens nothing for a host whose driver has no live events', () => {
    const subscribeEvents = vi.fn(() => () => undefined)
    const { service } = serviceWith([fakeDriver({ id: 'tanstack-source', subscribeEvents })])

    service.holdLiveEvents(REQUEST, HOLD_MS)

    expect(subscribeEvents).not.toHaveBeenCalled()
  })
})
