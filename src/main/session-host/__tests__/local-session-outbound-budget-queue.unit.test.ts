import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_MAX_PENDING_OUTBOUND_BYTES_GLOBAL,
  LocalSessionOutboundByteBudget,
} from '../local-session-outbound-budget'
import {
  advance,
  budgetWith,
  CAPACITY,
  CAPACITY_WAIT_MS,
  connection,
  EVICTION_RELEASE_WAIT_MS,
  evictableOwner,
  RESERVATION,
  settledState,
  UNREAD_FRAME,
  UNREAD_FRAME_BYTES,
  useFakeClock,
} from './local-session-outbound-budget.test-support'

describe('LocalSessionOutboundByteBudget queues and bounded frames', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('gives a queued frame its own wait when the frame ahead refills the budget', async () => {
    useFakeClock()
    // One unread frame fills it.
    const budget = budgetWith({ capacity: RESERVATION + UNREAD_FRAME_BYTES - 1 })
    const stalled = evictableOwner()
    stalled.hold(await budget.encode(UNREAD_FRAME, connection(), stalled))
    const ahead = evictableOwner()
    const first = budget.encode(UNREAD_FRAME, connection(), ahead)
    const second = settledState(budget.encode(UNREAD_FRAME, connection(), evictableOwner()))

    await advance(CAPACITY_WAIT_MS + 20)
    expect(stalled.evictions).toBe(1)
    const aheadLease = await first
    // The frame ahead holds the room again, but its reader is healthy: the queued one waits.
    await advance(50)
    expect(second.settled).toBe(false)
    expect(ahead.evictions).toBe(0)
    aheadLease.release()
    await advance(20)
    expect(second.settled).toBe(true)
    expect(second.failed).toBe(false)
  })

  it('writes a bounded handshake frame at once while a large frame waits for room', async () => {
    useFakeClock()
    const budget = budgetWith()
    const held = await budget.encode(UNREAD_FRAME, connection())
    const second = await budget.encode(UNREAD_FRAME, connection())
    const waiting = settledState(budget.encode({ ok: true }, connection()))
    const handshake = await budget.encode({ accepted: true }, connection(), undefined, {
      maxBytes: 1024,
    })
    expect(waiting.settled).toBe(false)
    handshake.release()
    held.release()
    second.release()
    await advance(10)
    expect(waiting.settled).toBe(true)
  })

  it('makes a frame larger than its bound wait like any frame', async () => {
    useFakeClock()
    const budget = budgetWith()
    const held = await budget.encode(UNREAD_FRAME, connection())
    const second = await budget.encode(UNREAD_FRAME, connection())
    const oversized = settledState(
      budget.encode(UNREAD_FRAME, connection(), undefined, { maxBytes: 1024 }),
    )
    await advance(10)
    expect(oversized.settled).toBe(false)
    expect(budget.peakBytes).toBeLessThanOrEqual(budget.maxBytes)
    held.release()
    second.release()
    await advance(10)
    expect(oversized.settled).toBe(true)
  })

  it('separates capacityWaitMs from encodeMs when encoding is slow without backpressure', async () => {
    let nowMs = 1_000
    const budget = new LocalSessionOutboundByteBudget(DEFAULT_MAX_PENDING_OUTBOUND_BYTES_GLOBAL, {
      now: () => nowMs,
    })
    const lease = await budget.encode(
      {
        toJSON: () => {
          nowMs += 1_250
          return { ok: true }
        },
      },
      connection(),
    )
    expect(lease.capacityWaitMs).toBe(0)
    expect(lease.encodeMs).toBe(1_250)
    lease.release()
  })

  it('reuses an oversized bounded buffer when uncongested and discards it to wait under encoderTurn when congested', async () => {
    useFakeClock()
    let nowMs = 0
    const budget = new LocalSessionOutboundByteBudget(CAPACITY, {
      capacityWaitMs: CAPACITY_WAIT_MS,
      evictionReleaseWaitMs: EVICTION_RELEASE_WAIT_MS,
      now: () => nowMs,
    })

    // Uncongested path: encoderTurn is idle and full room is available -> converts directly to a
    // lease without double-encoding.
    let uncongestedStringifies = 0
    const direct = await budget.encode(
      {
        toJSON: () => {
          uncongestedStringifies += 1
          nowMs += 45
          return UNREAD_FRAME
        },
      },
      connection(),
      undefined,
      { maxBytes: 1024 },
    )
    expect(uncongestedStringifies).toBe(1)
    expect(direct.capacityWaitMs).toBe(0)
    expect(direct.encodeMs).toBe(45)
    expect(budget.pendingBytes).toBe(direct.payload.byteLength)
    expect(budget.peakBytes).toBeGreaterThanOrEqual(direct.payload.byteLength)
    expect(budget.peakBytes).toBeLessThanOrEqual(budget.maxBytes)

    // Fill the remaining budget so a reserved turn cannot fit -> oversized bounded frame discards
    // its unreserved buffer across waitForRoom() and re-encodes under encoderTurn once room opens.
    const second = await budget.encode(UNREAD_FRAME, connection())
    const heldPendingBytes = budget.pendingBytes

    let stringified = 0
    const oversized = budget.encode(
      {
        toJSON: () => {
          stringified += 1
          nowMs += 120
          return UNREAD_FRAME
        },
      },
      connection(),
      undefined,
      { maxBytes: 1024 },
    )
    const state = settledState(oversized)
    await advance(10)
    expect(state.settled).toBe(false)
    expect(stringified).toBe(1)
    expect(budget.pendingBytes).toBe(heldPendingBytes)
    expect(budget.peakBytes).toBeLessThanOrEqual(budget.maxBytes)

    nowMs += 400
    direct.release()
    second.release()
    const lease = await oversized
    expect(stringified).toBe(2)
    expect(budget.pendingBytes).toBe(lease.payload.byteLength)
    expect(budget.peakBytes).toBeLessThanOrEqual(budget.maxBytes)
    expect(lease.encodeMs).toBe(120)
    expect(lease.capacityWaitMs).toBe(400)
    lease.release()
    expect(budget.pendingBytes).toBe(0)
  })

  it('lets bounded 1 MiB replies bypass the 72 MiB reservation while 193 MiB is pending', async () => {
    useFakeClock()
    const budget = new LocalSessionOutboundByteBudget(DEFAULT_MAX_PENDING_OUTBOUND_BYTES_GLOBAL)
    const chunk = { data: 'x'.repeat(25 * 1024 * 1024) }
    // Each 25 MiB logical message retains 25 MiB + 8 MiB chunk allowance = 33 MiB; 6 hold ~198 MiB,
    // leaving ~58 MiB free (under the 72 MiB reservation, well over a 1 MiB bounded reply).
    const held = []
    for (let index = 0; index < 6; index += 1) {
      held.push(await budget.encode(chunk, connection()))
    }
    expect(budget.pendingBytes).toBeGreaterThan(193 * 1024 * 1024)

    const reservedWaiting = settledState(budget.encode({ ok: 'reserved' }, connection()))
    await advance(10)
    expect(reservedWaiting.settled).toBe(false)

    const boundedReply = await budget.encode({ ok: 'small-reply' }, connection(), undefined, {
      maxBytes: 1024 * 1024,
    })
    expect(boundedReply.capacityWaitMs).toBe(0)
    expect(reservedWaiting.settled).toBe(false)

    boundedReply.release()
    for (const lease of held) lease.release()
    await advance(10)
    expect(reservedWaiting.settled).toBe(true)
  })
})
