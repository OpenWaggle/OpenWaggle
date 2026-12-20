import { SupportedModelId } from '@shared/types/brand'
import type { AgentTransportEvent } from '@shared/types/stream'
import { describe, expect, it } from 'vitest'
import { createSessionListener } from '../session-listener'

const usage = {
  input: 42,
  output: 8,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 50,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
}

describe('createSessionListener on a Run a usage limit pauses', () => {
  // ADR 0092: a usage limit pauses the Run for the person, so its attempt does not end the Run.
  it.each([
    [
      'a usage limit the pause holds',
      'You have hit your ChatGPT usage limit. Try again in ~33 min.',
      true,
    ],
    ['a failure the pause leaves alone', '500 Internal Server Error', false],
  ])('marks %s as an attempt the Run goes on from', (_name, errorMessage, pauses) => {
    const emitted: AgentTransportEvent[] = []
    const listener = createSessionListener(
      {
        model: SupportedModelId('openai-codex/gpt-6'),
        sessionEntries: null,
        onEvent: (event) => emitted.push(event),
        pausesOnError: (message) => message.includes('usage limit'),
      },
      'run-1',
    )

    listener({
      type: 'agent_end',
      willRetry: false,
      messages: [
        {
          role: 'assistant',
          content: [],
          api: 'openai-codex-responses',
          provider: 'openai-codex',
          model: 'gpt-6',
          usage,
          stopReason: 'error',
          errorMessage,
          timestamp: 1,
        },
      ],
    })

    expect(emitted[0]?.type === 'agent_end' && emitted[0].willRetry === true).toBe(pauses)
  })
})
