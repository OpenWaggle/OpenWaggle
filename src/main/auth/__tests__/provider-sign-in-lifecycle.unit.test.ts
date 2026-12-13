import { AUTH_TIMEOUT } from '@shared/constants/time'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DESKTOP_APP_PRESENCE_POLL_MS,
  runSignInChecksWhileDesktopAppConnected,
  SIGN_IN_CHECKS_STOP_GRACE_MS,
  startAuthLifecycle,
} from '../provider-sign-in-lifecycle'
import { testOAuth } from './provider-sign-in.test-support'

vi.mock('../../logger', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn() }),
}))

const connectivity = { anthropic: [true] }

function checks() {
  const isConnected = vi.fn((_provider: string) => {
    const next = connectivity.anthropic.length > 1 ? connectivity.anthropic.shift() : undefined
    return Effect.succeed(next ?? connectivity.anthropic[0] ?? false)
  })
  const oauth = testOAuth(['anthropic'], async () => undefined, { isConnected })
  return { oauth, isConnected, emitStatus: vi.fn() }
}

/*
 * The check loads Pi and builds a model runtime. At startup that sat on the main thread while the
 * window opened (W11); the window lists the accounts itself once Settings load, so the first check
 * waits.
 */
describe('provider sign-in checks', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    connectivity.anthropic = [true]
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('checks sign-ins after a delay, not at once, then on its interval', async () => {
    const lifecycle = checks()
    const stop = startAuthLifecycle(lifecycle)

    expect(lifecycle.isConnected).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(AUTH_TIMEOUT.LIFECYCLE_FIRST_CHECK_DELAY_MS)
    expect(lifecycle.isConnected).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(AUTH_TIMEOUT.LIFECYCLE_INTERVAL_MS)
    expect(lifecycle.isConnected).toHaveBeenCalledTimes(2)
    stop()
  })

  it('reports a sign-in that expired between two checks', async () => {
    connectivity.anthropic = [true, false]
    const lifecycle = checks()
    const stop = startAuthLifecycle(lifecycle)

    await vi.advanceTimersByTimeAsync(AUTH_TIMEOUT.LIFECYCLE_FIRST_CHECK_DELAY_MS)
    await vi.advanceTimersByTimeAsync(AUTH_TIMEOUT.LIFECYCLE_INTERVAL_MS)

    expect(lifecycle.emitStatus).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'error', provider: 'anthropic' }),
    )
    stop()
  })

  it('cancels a first check that has not run when stopped', async () => {
    const lifecycle = checks()
    const stop = startAuthLifecycle(lifecycle)
    stop()

    await vi.advanceTimersByTimeAsync(AUTH_TIMEOUT.LIFECYCLE_INTERVAL_MS)

    expect(lifecycle.isConnected).not.toHaveBeenCalled()
  })

  it('starts over on a second start instead of running two schedules', async () => {
    const lifecycle = checks()
    startAuthLifecycle(lifecycle)
    const stop = startAuthLifecycle(lifecycle)

    await vi.advanceTimersByTimeAsync(AUTH_TIMEOUT.LIFECYCLE_FIRST_CHECK_DELAY_MS)

    expect(lifecycle.isConnected).toHaveBeenCalledOnce()
    stop()
  })
})

// ADR 0079: a Host with no desktop app, such as one a Scheduled task started, never loads Pi for
// the checks; they run while an app shows their result.
describe('provider sign-in checks in the Session Host', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    connectivity.anthropic = [true]
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('never checks while no desktop app is connected', async () => {
    const lifecycle = checks()
    const stop = runSignInChecksWhileDesktopAppConnected({
      ...lifecycle,
      desktopAppConnected: () => false,
    })

    await vi.advanceTimersByTimeAsync(AUTH_TIMEOUT.LIFECYCLE_INTERVAL_MS * 2)

    expect(lifecycle.isConnected).not.toHaveBeenCalled()
    stop()
  })

  it('checks once a desktop app has been connected for the first check delay', async () => {
    const lifecycle = checks()
    const stop = runSignInChecksWhileDesktopAppConnected({
      ...lifecycle,
      desktopAppConnected: () => true,
    })

    await vi.advanceTimersByTimeAsync(DESKTOP_APP_PRESENCE_POLL_MS)
    expect(lifecycle.isConnected).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(AUTH_TIMEOUT.LIFECYCLE_FIRST_CHECK_DELAY_MS)
    expect(lifecycle.isConnected).toHaveBeenCalledOnce()
    stop()
  })

  it('keeps checking through a short drop and stops after the last app left', async () => {
    const lifecycle = checks()
    let connected = true
    const stop = runSignInChecksWhileDesktopAppConnected({
      ...lifecycle,
      desktopAppConnected: () => connected,
    })
    await vi.advanceTimersByTimeAsync(
      DESKTOP_APP_PRESENCE_POLL_MS + AUTH_TIMEOUT.LIFECYCLE_FIRST_CHECK_DELAY_MS,
    )
    expect(lifecycle.isConnected).toHaveBeenCalledOnce()

    // A window that reattaches within the grace keeps the schedule it had.
    connected = false
    await vi.advanceTimersByTimeAsync(DESKTOP_APP_PRESENCE_POLL_MS)
    connected = true
    await vi.advanceTimersByTimeAsync(AUTH_TIMEOUT.LIFECYCLE_INTERVAL_MS)
    expect(lifecycle.isConnected).toHaveBeenCalledTimes(2)

    connected = false
    await vi.advanceTimersByTimeAsync(SIGN_IN_CHECKS_STOP_GRACE_MS + DESKTOP_APP_PRESENCE_POLL_MS)
    await vi.advanceTimersByTimeAsync(AUTH_TIMEOUT.LIFECYCLE_INTERVAL_MS * 2)
    expect(lifecycle.isConnected).toHaveBeenCalledTimes(2)
    stop()
  })
})
