import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SessionHostLiveness } from '../../application/session-host-liveness'
import { SyncStallTracker } from '../../utils/sync-stall-attribution'
import { LocalSessionInflightCommands } from '../local-session-inflight-commands'
import { monitorSessionHostEventLoop } from '../session-host-event-loop-monitor'

const INTERVAL_MS = 250

describe('monitorSessionHostEventLoop', () => {
  let clock = 0
  const now = () => clock

  beforeEach(() => {
    vi.useFakeTimers()
    clock = 0
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  function tick(lateByMs = 0) {
    clock += INTERVAL_MS + lateByMs
    vi.advanceTimersByTime(INTERVAL_MS)
  }

  it('includes slow spans, active phases, GC stats, outbound bytes, and memory in stall logs and resets across ticks', () => {
    const logger = { warn: vi.fn() }
    const liveness = new SessionHostLiveness({
      idleGracePeriodMs: 60_000,
      requestShutdown: vi.fn(),
    })
    const releaseClient = liveness.acquire('client')
    const inflight = new LocalSessionInflightCommands(now, () => () => undefined)
    const tracker = new SyncStallTracker({ thresholdMs: 50, now })
    let emitGc: ((durationMs: number) => void) | undefined
    const disconnectGc = vi.fn()
    const outboundUsage = {
      pendingBytes: 12 * 1024 * 1024,
      peakBytes: 128 * 1024 * 1024,
      maxBytes: 256 * 1024 * 1024,
    }

    const stop = monitorSessionHostEventLoop(liveness, inflight, {
      logger,
      stallTracker: tracker,
      outboundByteUsage: () => outboundUsage,
      sampleIntervalMs: INTERVAL_MS,
      stallThresholdMs: 1_000,
      minReportIntervalMs: 1_000,
      now,
      observeGc: (onEntry) => {
        emitGc = onEntry
        return disconnectGc
      },
      memoryUsage: () => ({
        heapUsed: 150 * 1024 * 1024,
        rss: 320 * 1024 * 1024,
      }),
    })

    // Spans and GC from a healthy interval reset on the healthy tick.
    tracker.record('sqlite:select:session_nodes', 90, { count: 2000 })
    emitGc?.(45)
    tick(10)
    expect(logger.warn).not.toHaveBeenCalled()

    // Now simulate work during a stall window.
    const untrack = inflight.track({
      contract: 'host-ui-v1',
      request: { channel: 'sessions:get-detail' },
    })
    const endActive = tracker.start('outbound:encode-json')
    tracker.record('session:hydrate-detail', 640, { count: 400 })
    emitGc?.(120)
    emitGc?.(80.4)
    tick(1_500)

    expect(logger.warn).toHaveBeenCalledOnce()
    expect(logger.warn).toHaveBeenCalledWith(
      'Session Host event loop stalled; clients may have timed out.',
      expect.objectContaining({
        stalledMs: 1_500,
        livenessOwners: { client: 1 },
        inflightCommandCount: 1,
        slowSpans: [{ phase: 'session:hydrate-detail', durationMs: 640, count: 400 }],
        activePhases: ['outbound:encode-json'],
        gcMs: 200,
        gcCount: 2,
        outboundBytes: outboundUsage,
        heapUsedMb: 150,
        rssMb: 320,
      }),
    )

    endActive()
    untrack()

    // Next stall after reset carries empty slowSpans, zero GC, and no activePhases.
    for (let index = 0; index < 5; index += 1) tick(0)
    tick(1_200)
    expect(logger.warn).toHaveBeenCalledTimes(2)
    const secondReport = logger.warn.mock.calls[1]?.[1]
    expect(secondReport).toMatchObject({
      stalledMs: 1_200,
      slowSpans: [],
      gcMs: 0,
      gcCount: 0,
      outboundBytes: outboundUsage,
    })
    expect(secondReport).not.toHaveProperty('activePhases')

    stop()
    releaseClient()
    liveness.close()
    expect(disconnectGc).toHaveBeenCalledOnce()
  })

  it('wires PerformanceObserver for gc entries, drains takeRecords before describing or resetting, and disconnects on stop', () => {
    const observe = vi.fn()
    const disconnect = vi.fn()
    let pendingRecords: readonly { readonly duration: number }[] = []
    const takeRecords = vi.fn(() => {
      const drained = pendingRecords
      pendingRecords = []
      return drained
    })
    let observerCallback:
      | ((list: { readonly getEntries: () => readonly { readonly duration: number }[] }) => void)
      | undefined

    class FakePerformanceObserver {
      constructor(
        callback: (list: {
          readonly getEntries: () => readonly { readonly duration: number }[]
        }) => void,
      ) {
        observerCallback = callback
      }
      observe = observe
      disconnect = disconnect
      takeRecords = takeRecords
    }

    vi.stubGlobal('PerformanceObserver', FakePerformanceObserver)
    const logger = { warn: vi.fn() }
    const liveness = new SessionHostLiveness({
      idleGracePeriodMs: 60_000,
      requestShutdown: vi.fn(),
    })
    const inflight = new LocalSessionInflightCommands(now, () => () => undefined)
    const stop = monitorSessionHostEventLoop(liveness, inflight, {
      logger,
      stallTracker: new SyncStallTracker({ now }),
      sampleIntervalMs: INTERVAL_MS,
      stallThresholdMs: 1_000,
      now,
    })

    expect(observe).toHaveBeenCalledWith({ entryTypes: ['gc'] })
    // Pending GC records from a healthy tick are drained and discarded on that healthy tick.
    pendingRecords = [{ duration: 99 }]
    tick(0)
    expect(logger.warn).not.toHaveBeenCalled()

    // Callback-delivered and pending takeRecords() GC entries both land in the stall report.
    observerCallback?.({ getEntries: () => [{ duration: 35.2 }, { duration: 14.8 }] })
    pendingRecords = [{ duration: 25 }]
    tick(1_100)
    expect(takeRecords).toHaveBeenCalled()
    expect(logger.warn).toHaveBeenCalledWith(
      'Session Host event loop stalled; clients may have timed out.',
      expect.objectContaining({ gcMs: 75, gcCount: 3 }),
    )

    stop()
    liveness.close()
    expect(disconnect).toHaveBeenCalledOnce()
  })
})
