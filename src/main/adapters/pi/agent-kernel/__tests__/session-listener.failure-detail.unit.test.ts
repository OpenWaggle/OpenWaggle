import os from 'node:os'
import { SupportedModelId } from '@shared/types/brand'
import type { AgentTransportEvent } from '@shared/types/stream'
import { classifyErrorMessage } from '@shared/types/errors'
import { userFacingErrorText } from '@shared/utils/user-facing-error'
import { describe, expect, it } from 'vitest'
import { createSessionListener } from '../session-listener'

/*
 * A renderer that shows a failed turn's card again rebuilds it from the reply's raw error: it
 * classifies the raw text, then applies `userFacingErrorText` to the classified message
 * (`durable-turn-failure.ts`). It must read what the live card read: the failed `agent_end` this
 * listener emits.
 */
describe('a failed agent_end error', () => {
  it('is what the shared user-facing error gives for the reply raw error', () => {
    const raw = `503 Service Unavailable from ${os.homedir()}/work/app: x-api-key: sk-livesecretkey1234567890`
    const emitted: AgentTransportEvent[] = []
    const listener = createSessionListener(
      {
        model: SupportedModelId('qa/model'),
        sessionEntries: null,
        onEvent: (event) => emitted.push(event),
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
          api: 'openai-completions',
          provider: 'qa',
          model: 'model',
          usage: {
            input: 1,
            output: 1,
            cacheRead: 0,
            cacheWrite: 0,
            totalTokens: 2,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
          },
          stopReason: 'error',
          errorMessage: raw,
          timestamp: 1,
        },
      ],
    })

    const end = emitted.find((event) => event.type === 'agent_end')
    const classified = classifyErrorMessage(raw)
    expect(end?.type === 'agent_end' ? end.error : undefined).toEqual({
      message: userFacingErrorText(classified.message, os.homedir()),
      code: classified.code,
    })
    expect(JSON.stringify(end)).not.toMatch(/sk-livesecret/)
  })
})
