import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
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
  ])('renders %o as transcript text without a second Stop control', (retry, label) => {
    render(
      <StatusRow
        row={{ type: 'retry-status', ...retry }}
        extensions={{ registry: null, projectPaths: [] }}
      />,
    )

    expect(screen.getByText(label)).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })
})
