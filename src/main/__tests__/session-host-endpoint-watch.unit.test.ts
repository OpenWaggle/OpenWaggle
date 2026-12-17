import * as Effect from 'effect/Effect'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { overrideFileSystemInEachTest } from '../test-support/platform-file-system'

const mocks = vi.hoisted(() => ({
  endpointExists: vi.fn(() => true),
  hostLogError: vi.fn(),
}))

vi.mock('../logger', async (importOriginal) => {
  const original = await importOriginal<typeof import('../logger')>()
  const createLogger = (name: string) =>
    name === 'session-host-cli'
      ? { ...original.createLogger(name), error: mocks.hostLogError }
      : original.createLogger(name)
  return { ...original, createLogger }
})

import {
  UNADOPTABLE_HOST_SWEEP_INTERVAL_MS,
  watchUnadoptableSessionHostEndpoint,
} from '../session-host-endpoint-watch'

describe('unadoptable Session Host endpoint watch', () => {
  overrideFileSystemInEachTest({ exists: () => Effect.sync(() => mocks.endpointExists()) })

  afterEach(() => {
    vi.clearAllTimers()
    vi.useRealTimers()
    mocks.endpointExists.mockReturnValue(true)
  })

  it('stops the Host once its endpoint socket is deleted', async () => {
    vi.useFakeTimers()
    const stop = vi.fn(async () => undefined)
    const stopWatching = watchUnadoptableSessionHostEndpoint({
      endpoint: '/tmp/openwaggle-profile/session-host.sock',
      endpointDirectory: '/tmp/openwaggle-profile',
      stop,
    })
    try {
      mocks.endpointExists.mockReturnValue(true)
      await vi.advanceTimersByTimeAsync(UNADOPTABLE_HOST_SWEEP_INTERVAL_MS)
      expect(stop).not.toHaveBeenCalled()

      mocks.endpointExists.mockReturnValue(false)
      await vi.advanceTimersByTimeAsync(UNADOPTABLE_HOST_SWEEP_INTERVAL_MS)
      expect(stop).toHaveBeenCalledOnce()
    } finally {
      stopWatching()
      vi.useRealTimers()
    }
  })

  // A stop that fails is logged: nothing awaits it.
  it('logs a stop that fails', async () => {
    vi.useFakeTimers()
    const stopWatching = watchUnadoptableSessionHostEndpoint({
      endpoint: '/tmp/openwaggle-profile/session-host.sock',
      endpointDirectory: '/tmp/openwaggle-profile',
      stop: () => Promise.reject(new Error('MCP pool did not close')),
    })
    try {
      mocks.endpointExists.mockReturnValue(false)
      await vi.advanceTimersByTimeAsync(UNADOPTABLE_HOST_SWEEP_INTERVAL_MS)
      expect(mocks.hostLogError).toHaveBeenCalledWith('Session Host stop failed', {
        error: expect.stringContaining('MCP pool did not close'),
      })
    } finally {
      stopWatching()
    }
  })

  it('ignores endpoint watching for Windows named pipes', () => {
    const stop = vi.fn()
    const stopWatching = watchUnadoptableSessionHostEndpoint({
      endpoint: '',
      endpointDirectory: null,
      stop,
    })
    stopWatching()
    expect(stop).not.toHaveBeenCalled()
  })
})
