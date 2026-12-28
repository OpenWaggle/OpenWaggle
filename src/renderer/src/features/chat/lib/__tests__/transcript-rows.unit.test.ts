import type { UIMessage } from '@shared/types/chat-ui'
import { describe, expect, it } from 'vitest'
import { chatRowKeys } from '../transcript-row-keys'
import { resolveTranscriptRowKey, turnHasWork } from '../transcript-rows'
import type { ChatRow } from '../types-chat-row'

function message(id: string, role: UIMessage['role'], toolCall = false, sessionNodeId?: string) {
  const row: ChatRow = {
    type: 'message',
    message: {
      id,
      role,
      parts: toolCall
        ? [{ type: 'tool-call', id: `${id}-tool`, name: 'read', arguments: '{}', state: 'done' }]
        : [{ type: 'text', content: id }],
      ...(sessionNodeId ? { metadata: { sessionNodeId } } : {}),
    },
    isStreaming: false,
    isRunActive: true,
    showTurnDivider: false,
  }
  return row
}

function hasWork(rows: readonly ChatRow[], sentId: string) {
  return turnHasWork(rows, chatRowKeys(rows), `message:${sentId}`)
}

describe('turnHasWork', () => {
  it('is false for a turn that only answers', () => {
    expect(hasWork([message('u1', 'user'), message('a1', 'assistant')], 'u1')).toBe(false)
  })

  it('is true once the turn makes a tool call', () => {
    expect(hasWork([message('u1', 'user'), message('a1', 'assistant', true)], 'u1')).toBe(true)
  })

  it('counts a Waggle turn as work', () => {
    const waggle: ChatRow = {
      type: 'waggle-turn',
      id: 'waggle-1',
      turnDividerProps: { turnNumber: 1, agentLabel: 'A', agentColor: 'blue' },
      agentColor: 'blue',
      messages: [],
    }
    expect(hasWork([message('u1', 'user'), waggle], 'u1')).toBe(true)
  })

  it('judges the whole turn, including work before a steer inside it', () => {
    const rows = [message('u1', 'user'), message('a1', 'assistant', true), message('steer', 'user')]
    expect(hasWork(rows, 'u1')).toBe(true)
  })

  it('ignores work in earlier turns', () => {
    const rows = [message('u0', 'user'), message('a0', 'assistant', true), message('u1', 'user')]
    expect(hasWork(rows, 'u1')).toBe(false)
  })

  it('is false when the sent row is not in the list', () => {
    expect(hasWork([message('a1', 'assistant', true)], 'u1')).toBe(false)
  })
})

describe('resolveTranscriptRowKey', () => {
  it('returns the target key directly when it is already present', () => {
    const rows = [message('u1', 'user'), message('a1', 'assistant')]
    const keys = chatRowKeys(rows)
    expect(resolveTranscriptRowKey('message:u1', rows, keys)).toBe('message:u1')
  })

  it('resolves a persisted node key to the reconciled optimistic row key', () => {
    const rows = [message('optimistic-user-1', 'user', false, 'node-1'), message('a1', 'assistant')]
    const keys = chatRowKeys(rows)
    expect(resolveTranscriptRowKey('message:node-1', rows, keys)).toBe('message:optimistic-user-1')
  })

  it('leaves non-message keys, empty message prefixes, and unmatched keys unchanged', () => {
    const rows = [message('optimistic-user-1', 'user', false, 'node-1')]
    const keys = chatRowKeys(rows)
    expect(resolveTranscriptRowKey('waggle:w1', rows, keys)).toBe('waggle:w1')
    expect(resolveTranscriptRowKey('message:', rows, keys)).toBe('message:')
    expect(resolveTranscriptRowKey('message:missing', rows, keys)).toBe('message:missing')
  })
})
