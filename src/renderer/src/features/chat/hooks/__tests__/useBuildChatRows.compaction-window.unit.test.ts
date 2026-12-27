import { describe, expect, it } from 'vitest'
import type { AgentCompactionStatus } from '../../lib/compaction-lifecycle'
import { buildChatRows, createUserMessage, type UIMessage } from './useBuildChatRows.test-utils'

function userMessages(from: number, to: number) {
  return Array.from({ length: to - from }, (_, offset) =>
    createUserMessage(`user-${String(from + offset)}`, `message ${String(from + offset)}`),
  ) satisfies UIMessage[]
}

function runningManualCompaction(messageCountAtStart: number) {
  return {
    type: 'compacting',
    reason: 'manual',
    summaryCountAtStart: 0,
    timeline: [
      {
        id: 'manual',
        phase: 'running',
        reason: 'manual',
        summaryCountAtStart: 0,
        expectedSummaryCount: 1,
        messageCountAtStart,
      },
    ],
  } satisfies AgentCompactionStatus
}

function rowsFor(input: {
  readonly messages: UIMessage[]
  readonly compactionAnchorMessages: readonly UIMessage[]
  readonly compactionStatus: AgentCompactionStatus
}) {
  return buildChatRows({
    messages: input.messages,
    compactionAnchorMessages: input.compactionAnchorMessages,
    isLoading: false,
    error: undefined,
    lastUserMessage: null,
    dismissedError: null,
    sessionId: 'session-windowed-transcript',
    waggleMetadataLookup: {},
    phase: { current: null, completed: [], totalElapsedMs: 0 },
    compactionStatus: input.compactionStatus,
  })
}

function rowOrder(rows: ReturnType<typeof buildChatRows>) {
  return rows.map((row) => (row.type === 'message' ? row.message.id : row.type))
}

describe('buildChatRows compaction rows in a windowed transcript', () => {
  it('shows a running manual compaction after a transcript window shorter than the held messages', () => {
    // The chat holds the newest 400 messages; the transcript shows the newest 200 of them.
    const held = userMessages(100, 500)
    const shown = held.slice(200)

    const rows = rowsFor({
      messages: shown,
      compactionAnchorMessages: held,
      compactionStatus: runningManualCompaction(held.length),
    })

    expect(rowOrder(rows).slice(-2)).toEqual(['user-499', 'compaction-status'])
    expect(rows.at(-1)).toMatchObject({ type: 'compaction-status', state: 'manual-running' })
  })

  it('places a compaction after the message it followed when the window holds older messages', () => {
    // Loading earlier history made the transcript start before the held messages.
    const held = userMessages(100, 110)
    const shown = [...userMessages(50, 100), ...held]

    const rows = rowsFor({
      messages: shown,
      compactionAnchorMessages: held,
      compactionStatus: runningManualCompaction(4),
    })

    const order = rowOrder(rows)
    expect(order.indexOf('compaction-status')).toBe(order.indexOf('user-103') + 1)
  })

  it('keeps the timeline order when an earlier anchor falls before the window', () => {
    const held = userMessages(0, 300)
    const shown = held.slice(100)
    const status = {
      type: 'compacting',
      reason: 'threshold',
      summaryCountAtStart: 0,
      timeline: [
        {
          id: 'before-window',
          phase: 'completed',
          reason: 'threshold',
          summaryCountAtStart: 0,
          expectedSummaryCount: 1,
          messageCountAtStart: 50,
        },
        {
          id: 'latest',
          phase: 'running',
          reason: 'threshold',
          summaryCountAtStart: 0,
          expectedSummaryCount: 2,
          messageCountAtStart: 300,
        },
      ],
    } satisfies AgentCompactionStatus

    const rows = rowsFor({
      messages: shown,
      compactionAnchorMessages: held,
      compactionStatus: status,
    })

    const compactionRows = rows.filter((row) => row.type === 'compaction-status')
    expect(compactionRows.map((row) => row.id)).toEqual(['before-window', 'latest'])
    // The earlier compaction happened above the window: it opens the window, not its middle.
    expect(rows[0]).toMatchObject({ type: 'compaction-status', id: 'before-window' })
    expect(rows.at(-1)).toMatchObject({ type: 'compaction-status', id: 'latest' })
  })

  it('falls back to the count, clamped to the window, when no held message is displayed', () => {
    const held = userMessages(0, 10)
    const shown = [createUserMessage('persisted-a', 'a'), createUserMessage('persisted-b', 'b')]

    const inside = rowOrder(
      rowsFor({
        messages: shown,
        compactionAnchorMessages: held,
        compactionStatus: runningManualCompaction(1),
      }),
    )
    const past = rowOrder(
      rowsFor({
        messages: shown,
        compactionAnchorMessages: held,
        compactionStatus: runningManualCompaction(held.length),
      }),
    )

    expect(inside).toEqual(['persisted-a', 'compaction-status', 'persisted-b'])
    expect(past).toEqual(['persisted-a', 'persisted-b', 'compaction-status'])
  })

  it('leaves a live compaction off another branch that shares only earlier messages', () => {
    // The chat follows branch A; the transcript shows branch B, forked after user-2.
    const held = userMessages(0, 6)
    const shown = [...held.slice(0, 3), createUserMessage('branch-b', 'edited')]

    const rows = rowsFor({
      messages: shown,
      compactionAnchorMessages: held,
      compactionStatus: runningManualCompaction(held.length),
    })

    expect(rowOrder(rows)).toEqual(['user-0', 'user-1', 'user-2', 'branch-b'])
  })

  it('places the timeline a retry holds on to', () => {
    const held = userMessages(100, 500)
    const shown = held.slice(200)
    const status = {
      type: 'retrying',
      attempt: 1,
      maxAttempts: 3,
      delayMs: 1_000,
      endsAt: 1_000,
      errorMessage: 'overloaded',
      previousCompactionStatus: runningManualCompaction(held.length),
    } satisfies AgentCompactionStatus

    const rows = rowsFor({
      messages: shown,
      compactionAnchorMessages: held,
      compactionStatus: status,
    })

    expect(rowOrder(rows)).toContain('compaction-status')
    expect(rowOrder(rows).indexOf('compaction-status')).toBe(rowOrder(rows).indexOf('user-499') + 1)
  })
})
