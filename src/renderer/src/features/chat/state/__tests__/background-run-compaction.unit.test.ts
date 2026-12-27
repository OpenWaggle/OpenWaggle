import type { AgentTransportEvent } from '@shared/types/stream'
import { describe, expect, it } from 'vitest'
import { applyCompactionSnapshotEvent } from '../background-run-compaction'

const MESSAGES = [
  { id: 'user-1', role: 'user' as const, parts: [{ type: 'text' as const, content: 'Start' }] },
]

function apply(
  status: Parameters<typeof applyCompactionSnapshotEvent>[0],
  event: AgentTransportEvent,
) {
  return applyCompactionSnapshotEvent(status, event, MESSAGES)
}

describe('background compaction lifecycle', () => {
  it('restores retry state and its prior timeline across cached snapshots', () => {
    const completed = apply(null, {
      type: 'compaction_end',
      reason: 'threshold',
      result: {},
      aborted: false,
      willRetry: false,
      timestamp: 1,
    })
    const retrying = apply(completed, {
      type: 'auto_retry_start',
      attempt: 1,
      maxAttempts: 3,
      delayMs: 100,
      errorMessage: 'temporary',
      timestamp: 2,
    })

    expect(retrying).toMatchObject({
      type: 'retrying',
      previousCompactionStatus: { timeline: [{ id: '1:0', phase: 'completed' }] },
    })
    expect(
      apply(retrying, { type: 'auto_retry_end', success: true, attempt: 1, timestamp: 3 }),
    ).toEqual(completed)
  })

  it("keeps the provider of a rate-limit wait on a background Run's retry", () => {
    expect(
      apply(null, {
        type: 'auto_retry_start',
        attempt: 0,
        maxAttempts: 3,
        delayMs: 23_000,
        errorMessage:
          'Rate limited by Anthropic: another Run on this connection was asked to wait.',
        rateLimitedBy: 'Anthropic',
        timestamp: 1,
      }),
    ).toMatchObject({ type: 'retrying', attempt: 0, delayMs: 23_000, rateLimitedBy: 'Anthropic' })
  })

  // #735: a Session switch replays the Run's buffered `auto_retry_start` later; the row counts down
  // to the end the event set, not to its delay from the replay.
  it.each([
    [{ delayMs: 460_000 }, 1_000 + 460_000],
    [{ delayMs: 33 * 60_000, retriesAt: 5_000_000 }, 5_000_000],
  ])('ends a replayed retry wait %o where the event set it', (wait, endsAt) => {
    expect(
      apply(null, {
        type: 'auto_retry_start',
        attempt: 1,
        maxAttempts: 3,
        errorMessage: '429',
        timestamp: 1_000,
        ...wait,
      }),
    ).toMatchObject({ type: 'retrying', endsAt })
  })

  it('drops the retry status when Stop cancels the wait', () => {
    const retrying = apply(null, {
      type: 'auto_retry_start',
      attempt: 0,
      maxAttempts: 3,
      delayMs: 900_000,
      errorMessage: 'Rate limited by Anthropic: another Run on this connection was asked to wait.',
      rateLimitedBy: 'Anthropic',
      timestamp: 1,
    })

    expect(
      apply(retrying, {
        type: 'auto_retry_end',
        success: false,
        attempt: 0,
        cancelled: true,
        timestamp: 2,
      }),
    ).toBeNull()
  })

  it('ends a retry once the retried response starts streaming', () => {
    const retrying = apply(null, {
      type: 'auto_retry_start',
      attempt: 1,
      maxAttempts: 3,
      delayMs: 5000,
      errorMessage: '503 Service Unavailable',
      timestamp: 1,
    })

    expect(
      apply(retrying, {
        type: 'message_start',
        messageId: 'retry-1',
        role: 'assistant',
        timestamp: 2,
      }),
    ).toBeNull()
  })

  it('retains earlier completions when a later compaction fails', () => {
    const completed = apply(null, {
      type: 'compaction_end',
      reason: 'threshold',
      result: {},
      aborted: false,
      willRetry: false,
      timestamp: 1,
    })
    const running = apply(completed, {
      type: 'compaction_start',
      reason: 'threshold',
      timestamp: 2,
    })
    const afterFailure = apply(running, {
      type: 'compaction_end',
      reason: 'threshold',
      result: null,
      aborted: false,
      willRetry: false,
      errorMessage: 'Compaction failed',
      timestamp: 3,
    })

    expect(afterFailure).toMatchObject({
      type: 'completed',
      timeline: [{ id: '1:0', phase: 'completed' }],
    })
  })
})
