import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { retryStatusLabel, usageLimitRetryTime } from '../../lib/chat-status-row-model'
import { StatusRow } from '../AgentLoopStatusRow'

// The status row does not tick, so a usage-limit wait names its clock time (ADR 0092).
const NOW = new Date(2026, 11, 18, 14, 0).getTime()
const IN_33_MINUTES = NOW + 33 * 60_000
const IN_3_DAYS = NOW + 3 * 24 * 60 * 60_000

describe('retry status row', () => {
  it.each([
    [{ attempt: 1, maxAttempts: 2, delayMs: 2_500 }, 'Retrying (1/2) in 3s…'],
    // #511: the provider's own wait, for this Run's retry or another Run's rate limit.
    [
      { attempt: 1, maxAttempts: 3, delayMs: 23_000, rateLimitedBy: 'Anthropic' },
      'Rate limited by Anthropic, retrying in 23 s…',
    ],
    [
      { attempt: 0, maxAttempts: 3, delayMs: 22_100, rateLimitedBy: 'Anthropic' },
      'Rate limited by Anthropic, continuing in 23 s…',
    ],
    // A rate limit's longest wait still reads as one.
    [
      { attempt: 1, maxAttempts: 3, delayMs: 119_000, rateLimitedBy: 'Anthropic' },
      'Rate limited by Anthropic, retrying in 119 s…',
    ],
    // ADR 0092: the person chose Wait for reset on a usage-limit pause, however long the wait.
    [
      { attempt: 1, maxAttempts: 1, delayMs: 33 * 60_000, retriesAt: IN_33_MINUTES },
      `Waiting for the usage limit to reset, retrying at ${usageLimitRetryTime(IN_33_MINUTES, NOW)}…`,
    ],
    [
      { attempt: 1, maxAttempts: 1, delayMs: 60_000, retriesAt: NOW + 60_000 },
      `Waiting for the usage limit to reset, retrying at ${usageLimitRetryTime(NOW + 60_000, NOW)}…`,
    ],
    [
      { attempt: 1, maxAttempts: 1, delayMs: 0, retriesAt: NOW },
      `Waiting for the usage limit to reset, retrying at ${usageLimitRetryTime(NOW, NOW)}…`,
    ],
    [
      { attempt: 1, maxAttempts: 1, delayMs: IN_3_DAYS - NOW, retriesAt: IN_3_DAYS },
      `Waiting for the usage limit to reset, retrying at ${usageLimitRetryTime(IN_3_DAYS, NOW)}…`,
    ],
  ])('renders %o as transcript text without a second Stop control', (retry, label) => {
    render(
      <StatusRow
        row={{ type: 'retry-status', attempt: retry.attempt, label: retryStatusLabel(retry, NOW) }}
        extensions={{ registry: null, projectPaths: [] }}
      />,
    )

    expect(screen.getByText(label)).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })
})
