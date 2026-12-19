import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { retryStatusLabel } from '../../lib/chat-status-row-model'
import { StatusRow } from '../AgentLoopStatusRow'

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
    // ADR 0092: the person chose Wait for reset on a usage-limit pause.
    [
      { attempt: 1, maxAttempts: 1, delayMs: 33 * 60_000 },
      'Waiting for the usage limit to reset, retrying in 33m 0s…',
    ],
  ])('renders %o as transcript text without a second Stop control', (retry, label) => {
    render(
      <StatusRow
        row={{ type: 'retry-status', attempt: retry.attempt, label: retryStatusLabel(retry) }}
        extensions={{ registry: null, projectPaths: [] }}
      />,
    )

    expect(screen.getByText(label)).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })
})
