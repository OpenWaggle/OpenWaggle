import type { MemoryTranscriptMarker } from '@shared/types/memory'
import { describe, expect, it } from 'vitest'
import { buildChatRows, createUserMessage, type UIMessage } from './useBuildChatRows.test-utils'

function markerMessage(id: string, marker: MemoryTranscriptMarker) {
  const message: UIMessage = {
    id,
    role: 'assistant',
    parts: [{ type: 'text', content: 'Memory marker' }],
    metadata: { memory: marker },
  }
  return message
}

function rowsFor(messages: UIMessage[]) {
  return buildChatRows({
    messages,
    isLoading: false,
    error: undefined,
    lastUserMessage: null,
    dismissedError: null,
    sessionId: 'session-memory',
    waggleMetadataLookup: {},
    phase: { current: null, completed: [], totalElapsedMs: 0 },
  })
}

describe('buildChatRows Memory markers (Memory)', () => {
  it('turns each Memory marker into its own row where it was stored', () => {
    const loaded: MemoryTranscriptMarker = {
      kind: 'loaded',
      notes: [{ scope: 'personal', noteId: 'n_1', text: 'Answers in Spanish' }],
      sets: [{ scope: 'personal', loaded: 1, overLimit: 0 }],
    }
    const unavailable: MemoryTranscriptMarker = {
      kind: 'unavailable',
      reason: 'The notes folder can’t be read.',
      openingKept: false,
    }
    const reply: UIMessage = {
      id: 'a1',
      role: 'assistant',
      parts: [{ type: 'text', content: 'Hola' }],
    }

    const rows = rowsFor([
      createUserMessage('u1', 'hello'),
      markerMessage('m1', loaded),
      markerMessage('m2', unavailable),
      reply,
    ])

    expect(rows.map((row) => row.type)).toEqual([
      'message',
      'memory-marker',
      'memory-marker',
      'message',
    ])
    expect(rows[1]).toEqual({ type: 'memory-marker', id: 'm1', marker: loaded })
    expect(rows[2]).toEqual({ type: 'memory-marker', id: 'm2', marker: unavailable })
  })
})
