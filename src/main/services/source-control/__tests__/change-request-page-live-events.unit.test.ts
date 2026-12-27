import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readChangeRequestFromWindow } from '../change-request-page-api'
import { pageBackend } from './change-request-page-fixtures'
import { detail, fakeDriver, ok } from './change-request-service-fixtures'

/* A detail the Pull requests page shows keeps its host's live events open (ADR 0109). */

const TARGET = { url: 'https://source.tanstack.com/@acme/app/pull/7' }
/** The page reads a shown detail every minute; a hold outlasts two of those reads. */
const WINDOW_READ_MS = 60_000

function liveDriver() {
  const stop = vi.fn()
  const subscribeEvents = vi.fn(() => stop)
  const driver = fakeDriver(
    {
      id: 'tanstack-source',
      detail: vi.fn(async () => ok(detail())),
      checks: vi.fn(async () => ok({ headCommit: 'abc', state: 'passing' as const, checks: [] })),
      subscribeEvents,
    },
    { liveEvents: true, checks: true },
  )
  return { driver, subscribeEvents, stop }
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe("a shown detail and its host's live events", () => {
  it('opens one stream while the window keeps reading the detail, and closes it after', async () => {
    const live = liveDriver()
    const { backend } = pageBackend([live.driver], {
      hosts: [{ provider: 'tanstack-source', host: 'source.tanstack.com' }],
    })

    await readChangeRequestFromWindow(TARGET, 'detail', backend)
    vi.advanceTimersByTime(WINDOW_READ_MS)
    await readChangeRequestFromWindow(TARGET, 'detail', backend)
    vi.advanceTimersByTime(2 * WINDOW_READ_MS)

    expect(live.subscribeEvents).toHaveBeenCalledOnce()
    expect(live.stop).not.toHaveBeenCalled()

    vi.advanceTimersByTime(WINDOW_READ_MS)
    expect(live.stop).toHaveBeenCalledOnce()
  })

  it('opens none for a read that is not a shown detail', async () => {
    const live = liveDriver()
    const { backend } = pageBackend([live.driver])

    await readChangeRequestFromWindow(TARGET, 'checks', backend)

    expect(live.subscribeEvents).not.toHaveBeenCalled()
  })
})
