import type { Logger } from '@shared/types/logger'
import type { SessionHostLiveness } from '../application/session-host-liveness'
import {
  SESSION_HOST_LIVENESS_KINDS,
  type SessionHostLivenessKind,
} from '../application/session-host-liveness-kinds'
import { createLogger } from '../logger'
import { startEventLoopStallMonitor } from '../utils/event-loop-stall-monitor'
import { hostSyncStallTracker, type SyncStallTracker } from '../utils/sync-stall-attribution'
import type { LocalSessionInflightCommands } from './local-session-inflight-commands'

const logger = createLogger('session-host/runtime')
const BYTES_PER_MIB = 1024 * 1024
const DECIMAL_ROUND_FACTOR = 10

export interface SessionHostOutboundByteUsage {
  readonly pendingBytes: number
  readonly peakBytes: number
  readonly maxBytes: number
}

export interface SessionHostGcObserverHandle {
  readonly flush?: () => void
  readonly stop: () => void
}

export interface MonitorSessionHostEventLoopOptions {
  readonly outboundByteUsage?: () => SessionHostOutboundByteUsage | undefined
  readonly stallTracker?: SyncStallTracker
  readonly logger?: Pick<Logger, 'warn'>
  readonly sampleIntervalMs?: number
  readonly stallThresholdMs?: number
  readonly minReportIntervalMs?: number
  readonly now?: () => number
  readonly observeGc?: (
    onEntry: (durationMs: number) => void,
  ) => (() => void) | SessionHostGcObserverHandle
  readonly memoryUsage?: () => { readonly heapUsed: number; readonly rss: number }
}

function bytesToMib(bytes: number) {
  return Math.round((bytes / BYTES_PER_MIB) * DECIMAL_ROUND_FACTOR) / DECIMAL_ROUND_FACTOR
}

function observeProcessGc(onEntry: (durationMs: number) => void) {
  if (typeof globalThis.PerformanceObserver !== 'function') {
    return { stop: () => undefined } satisfies SessionHostGcObserverHandle
  }
  try {
    const observer = new globalThis.PerformanceObserver((list) => {
      for (const entry of list.getEntries()) onEntry(entry.duration)
    })
    observer.observe({ entryTypes: ['gc'] })
    return {
      flush: () => {
        for (const entry of observer.takeRecords()) onEntry(entry.duration)
      },
      stop: () => observer.disconnect(),
    } satisfies SessionHostGcObserverHandle
  } catch {
    // Runtimes without GC performance entries leave GC counters at zero.
    return { stop: () => undefined } satisfies SessionHostGcObserverHandle
  }
}

/**
 * Every client of this Host times out when its single event loop is blocked, and the Host itself
 * cannot log while blocked, so stalls used to leave no trace here. Record each one afterwards with
 * the commands, liveness owners, slow synchronous spans, GC totals, outbound byte usage, and
 * process memory that were active during the stall window.
 */
export function monitorSessionHostEventLoop(
  liveness: SessionHostLiveness,
  inflightCommands: LocalSessionInflightCommands,
  options: MonitorSessionHostEventLoopOptions = {},
) {
  const tracker = options.stallTracker ?? hostSyncStallTracker
  const readMemory = options.memoryUsage ?? (() => process.memoryUsage())
  let gcMs = 0
  let gcCount = 0
  const gcObserverResult = (options.observeGc ?? observeProcessGc)((durationMs) => {
    gcMs += durationMs
    gcCount += 1
  })
  const gcObserver: SessionHostGcObserverHandle =
    typeof gcObserverResult === 'function' ? { stop: gcObserverResult } : gcObserverResult
  const resetGc = () => {
    gcMs = 0
    gcCount = 0
  }

  const stopMonitor = startEventLoopStallMonitor({
    logger: options.logger ?? logger,
    message: 'Session Host event loop stalled; clients may have timed out.',
    ...(options.sampleIntervalMs === undefined
      ? {}
      : { sampleIntervalMs: options.sampleIntervalMs }),
    ...(options.stallThresholdMs === undefined
      ? {}
      : { stallThresholdMs: options.stallThresholdMs }),
    ...(options.minReportIntervalMs === undefined
      ? {}
      : { minReportIntervalMs: options.minReportIntervalMs }),
    ...(options.now === undefined ? {} : { now: options.now }),
    onHealthyTick: () => {
      tracker.clear()
      gcObserver.flush?.()
      resetGc()
    },
    describe: () => {
      const livenessOwners: Partial<Record<SessionHostLivenessKind, number>> = {}
      for (const kind of SESSION_HOST_LIVENESS_KINDS) {
        const count = liveness.ownerCount(kind)
        if (count !== 0) livenessOwners[kind] = count
      }
      const slowSpans = tracker.drain()
      const activePhases = tracker.activePhases()
      gcObserver.flush?.()
      const windowGcMs = Math.round(gcMs)
      const windowGcCount = gcCount
      resetGc()
      const outboundBytes = options.outboundByteUsage?.()
      const memory = readMemory()
      return {
        ...inflightCommands.describe(),
        livenessOwners,
        slowSpans,
        ...(activePhases.length > 0 ? { activePhases } : {}),
        gcMs: windowGcMs,
        gcCount: windowGcCount,
        ...(outboundBytes === undefined ? {} : { outboundBytes }),
        heapUsedMb: bytesToMib(memory.heapUsed),
        rssMb: bytesToMib(memory.rss),
      }
    },
  })

  return () => {
    stopMonitor()
    gcObserver.stop()
  }
}
