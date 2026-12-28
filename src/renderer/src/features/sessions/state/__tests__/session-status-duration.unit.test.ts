import { SessionId } from '@shared/types/brand'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextRunDurationMaps, syncHydratedRunStart } from '../session-status-duration'

const SESSION_ID = SessionId('s-duration')

describe('session-status-duration', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(10_000)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('records runStartedAt when a run enters an in-flight state and clears stale lastTurnDurationMs', () => {
    const result = nextRunDurationMaps({
      id: SESSION_ID,
      previousStatus: 'completed',
      nextStatus: 'working',
      runStartedAt: new Map(),
      lastTurnDurationMs: new Map([[SESSION_ID, 4_500]]),
    })

    expect(result.runStartedAt?.get(SESSION_ID)).toBe(10_000)
    expect(result.lastTurnDurationMs?.has(SESSION_ID)).toBe(false)
  })

  it('records lastTurnDurationMs and removes runStartedAt when an in-flight run completes', () => {
    vi.setSystemTime(15_250)
    const result = nextRunDurationMaps({
      id: SESSION_ID,
      previousStatus: 'working',
      nextStatus: 'completed',
      runStartedAt: new Map([[SESSION_ID, 10_000]]),
      lastTurnDurationMs: new Map(),
    })

    expect(result.runStartedAt?.has(SESSION_ID)).toBe(false)
    expect(result.lastTurnDurationMs?.get(SESSION_ID)).toBe(5_250)
  })

  it('clears runStartedAt without recording duration when transitioning to awaiting-input', () => {
    const result = nextRunDurationMaps({
      id: SESSION_ID,
      previousStatus: 'working',
      nextStatus: 'awaiting-input',
      runStartedAt: new Map([[SESSION_ID, 10_000]]),
      lastTurnDurationMs: new Map(),
    })

    expect(result.runStartedAt?.has(SESSION_ID)).toBe(false)
    expect(result.lastTurnDurationMs).toBeUndefined()
  })

  it('syncHydratedRunStart sets fallback start time and clears stale lastTurnDurationMs', () => {
    const runStartedAt = new Map<SessionId, number>()
    const lastTurnDurationMs = new Map<SessionId, number>([[SESSION_ID, 9_000]])

    const changed = syncHydratedRunStart(
      runStartedAt,
      lastTurnDurationMs,
      SESSION_ID,
      'working',
      8_000,
    )

    expect(changed).toBe(true)
    expect(runStartedAt.get(SESSION_ID)).toBe(8_000)
    expect(lastTurnDurationMs.has(SESSION_ID)).toBe(false)
  })

  it('seeds runStartedAt from sourceUpdatedAt when hydrating an already-running session', () => {
    const result = nextRunDurationMaps({
      id: SESSION_ID,
      previousStatus: 'idle',
      nextStatus: 'working',
      runStartedAt: new Map(),
      lastTurnDurationMs: new Map(),
      sourceUpdatedAt: 6_500,
    })

    expect(result.runStartedAt?.get(SESSION_ID)).toBe(6_500)
  })

  it('records lastTurnDurationMs when syncHydratedRunStart observes a terminal status', () => {
    const runStartedAt = new Map<SessionId, number>([[SESSION_ID, 4_000]])
    const lastTurnDurationMs = new Map<SessionId, number>()

    const changed = syncHydratedRunStart(
      runStartedAt,
      lastTurnDurationMs,
      SESSION_ID,
      'completed',
      9_500,
    )

    expect(changed).toBe(true)
    expect(runStartedAt.has(SESSION_ID)).toBe(false)
    expect(lastTurnDurationMs.get(SESSION_ID)).toBe(5_500)
  })
})
