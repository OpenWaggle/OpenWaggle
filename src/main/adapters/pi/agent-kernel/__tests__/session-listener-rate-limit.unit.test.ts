import { SupportedModelId } from '@shared/types/brand'
import type { AgentTransportEvent } from '@shared/types/stream'
import { describe, expect, it } from 'vitest'
import { createSessionListener } from '../session-listener'

describe('createSessionListener rate-limited retries', () => {
  it('names the provider whose rate limit a retry waits for (#511)', () => {
    const emitted: AgentTransportEvent[] = []
    const listener = createSessionListener(
      {
        model: SupportedModelId('anthropic/claude-sonnet-4-5'),
        sessionEntries: null,
        onEvent: (event) => emitted.push(event),
        retryRateLimitedBy: () => 'Anthropic',
      },
      'run-1',
    )

    listener({
      type: 'auto_retry_start',
      attempt: 1,
      maxAttempts: 3,
      delayMs: 23_000,
      errorMessage: '429 rate_limit_error',
    })

    expect(emitted).toMatchObject([
      { type: 'auto_retry_start', attempt: 1, delayMs: 23_000, rateLimitedBy: 'Anthropic' },
    ])
  })
})
