import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { usageLimitRetryTime } from '../../lib/chat-status-row-model'
import type { RetryWait } from '../../lib/types-chat-row'
import { StatusRow } from '../AgentLoopStatusRow'

const NOW = new Date(2026, 11, 18, 14, 0).getTime()
const IN_33_MINUTES = NOW + 33 * 60_000
const EXTENSIONS = { registry: null, projectPaths: [] }

/** A wait that started `startedAgo` ms before now. */
function wait(fields: Omit<RetryWait, 'endsAt'>, startedAgo = 0) {
  return { ...fields, endsAt: NOW - startedAgo + fields.delayMs } satisfies RetryWait
}

function renderRow(retry: RetryWait) {
  return render(
    <StatusRow
      row={{ type: 'retry-status', attempt: retry.attempt, wait: retry }}
      extensions={EXTENSIONS}
    />,
  )
}

describe('retry status row', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it.each([
    [wait({ attempt: 1, maxAttempts: 2, delayMs: 2_500 }), 'Retrying (1/2) in 3s…'],
    // #511: the provider's own wait, for this Run's retry or another Run's rate limit.
    [
      wait({ attempt: 1, maxAttempts: 3, delayMs: 23_000, rateLimitedBy: 'Anthropic' }),
      'Rate limited by Anthropic, retrying in 23 s…',
    ],
    [
      wait({ attempt: 0, maxAttempts: 3, delayMs: 22_100, rateLimitedBy: 'Anthropic' }),
      'Rate limited by Anthropic, continuing in 23 s…',
    ],
    // #735: a wait of a minute or more reads in minutes.
    [
      wait({ attempt: 0, maxAttempts: 3, delayMs: 460_000, rateLimitedBy: 'Anthropic' }),
      'Rate limited by Anthropic, continuing in 7 min 40 s…',
    ],
    [
      wait({ attempt: 1, maxAttempts: 3, delayMs: 15 * 60_000, rateLimitedBy: 'Anthropic' }),
      'Rate limited by Anthropic, retrying in 15 min…',
    ],
    // A wait that is over: the retried request is on its way.
    [
      wait({ attempt: 1, maxAttempts: 3, delayMs: 23_000, rateLimitedBy: 'Anthropic' }, 30_000),
      'Rate limited by Anthropic, retrying…',
    ],
    [wait({ attempt: 2, maxAttempts: 3, delayMs: 4_000 }, 5_000), 'Retrying (2/3)…'],
    // An end ahead of this clock by more than the wait (another machine's clock) reads no longer.
    [
      {
        attempt: 1,
        maxAttempts: 3,
        delayMs: 23_000,
        endsAt: NOW + 60 * 60_000,
        rateLimitedBy: 'Anthropic',
      },
      'Rate limited by Anthropic, retrying in 23 s…',
    ],
    // ADR 0092: the person chose Wait for reset on a usage-limit pause (the day-aware time is
    // pinned in usage-limit-retry-time.unit.test.ts).
    [
      {
        attempt: 1,
        maxAttempts: 1,
        delayMs: 33 * 60_000,
        endsAt: IN_33_MINUTES,
        retriesAt: IN_33_MINUTES,
      },
      `Waiting for the usage limit to reset, retrying at ${usageLimitRetryTime(IN_33_MINUTES, NOW)}…`,
    ],
  ])('renders %o as transcript text without a second Stop control', (retry, label) => {
    renderRow(retry)

    expect(screen.getByText(label)).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('counts a long wait down every second (issue 735)', () => {
    renderRow(wait({ attempt: 0, maxAttempts: 3, delayMs: 460_000, rateLimitedBy: 'Anthropic' }))

    act(() => {
      vi.advanceTimersByTime(1_000)
    })
    expect(
      screen.getByText('Rate limited by Anthropic, continuing in 7 min 39 s…'),
    ).toBeInTheDocument()

    act(() => {
      vi.advanceTimersByTime(400_000)
    })
    expect(screen.getByText('Rate limited by Anthropic, continuing in 59 s…')).toBeInTheDocument()
  })

  it('counts to the wait’s end, not from when the row mounted, after a Session switch (issue 735)', () => {
    // The wait started 100 s before this Session was opened again.
    renderRow(
      wait({ attempt: 1, maxAttempts: 3, delayMs: 460_000, rateLimitedBy: 'Anthropic' }, 100_000),
    )

    expect(screen.getByText('Rate limited by Anthropic, retrying in 6 min…')).toBeInTheDocument()
  })

  it('ticks only while a counting wait is shown', () => {
    const counting = renderRow(wait({ attempt: 1, maxAttempts: 3, delayMs: 2_000 }))
    expect(vi.getTimerCount()).toBe(1)
    counting.unmount()
    expect(vi.getTimerCount()).toBe(0)

    renderRow({
      attempt: 1,
      maxAttempts: 1,
      delayMs: 33 * 60_000,
      endsAt: IN_33_MINUTES,
      retriesAt: IN_33_MINUTES,
    })
    expect(vi.getTimerCount()).toBe(0)
  })
})
