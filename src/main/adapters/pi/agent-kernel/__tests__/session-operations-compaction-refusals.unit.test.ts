import type { Message } from '@shared/types/agent'
import { SessionId, SupportedModelId } from '@shared/types/brand'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'
import { compactPiSession } from '../session-operations'

const compact = vi.hoisted(() => vi.fn<() => Promise<never>>())

vi.mock('../session-runtime', () => ({
  createPiSessionRuntime: vi.fn(),
  withReadOnlyPiSession: vi.fn(),
  withPiSession: async (_input: unknown, operation: (session: unknown) => unknown) =>
    operation({ abortCompaction: vi.fn(), compact, subscribe: vi.fn() }),
}))

vi.mock('../session-manager', () => ({
  resolveSessionWorkingPath: () => '/repo',
  findExistingPiSessionFile: () => '/repo/session.jsonl',
}))

function sessionWithTranscript() {
  return {
    session: {
      id: SessionId('compaction-refusals'),
      title: 'Compaction refusals',
      projectPath: '/repo',
      piSessionId: 'pi-session-1',
      piSessionFile: '/repo/session.jsonl',
      messages: [fromPartial<Message>({ id: 'm1', role: 'user' })],
      createdAt: 1,
      updatedAt: 2,
    },
    model: SupportedModelId('openai/gpt-5.5'),
  }
}

describe('a manual compaction Pi refuses as nothing new to compact', () => {
  it.each([
    ['Nothing to compact (session too small)', 'nothing_to_compact'],
    ['Already compacted', 'already_compacted'],
  ])(
    "refuses Pi's %j with code %s, which the window answers as an outcome",
    async (message, code) => {
      compact.mockRejectedValueOnce(new Error(message))

      await expect(compactPiSession(sessionWithTranscript())).rejects.toMatchObject({
        code,
        message,
      })
    },
  )

  it('leaves any other failure as Pi threw it', async () => {
    const failure = new Error('Compaction failed: 503 Service Unavailable')
    compact.mockRejectedValueOnce(failure)

    await expect(compactPiSession(sessionWithTranscript())).rejects.toBe(failure)
  })
})
