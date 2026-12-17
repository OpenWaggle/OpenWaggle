import { SAVE_NOTE_TOOL_NAME, SEARCH_NOTES_TOOL_NAME } from '@shared/constants/memory'
import type { UIMessage } from '@shared/types/chat-ui'
import { describe, expect, it } from 'vitest'
import { applyTurnFolds } from '../turn-fold'
import type { ChatRow } from '../types-chat-row'

function row(id: string, role: UIMessage['role'], parts: UIMessage['parts']) {
  const result: ChatRow = {
    type: 'message',
    message: { id, role, parts },
    isStreaming: false,
    isRunActive: false,
    showTurnDivider: false,
  }
  return result
}

function toolCall(id: string, name: string) {
  return { type: 'tool-call', id, name, arguments: '{}', state: 'input-complete' } as const
}

const SETTLED = {
  isLoading: false,
  settledRunDurationMs: 4_000,
  turnDurationsByAnchorMessageId: new Map<string, number>(),
  interrupted: false,
  expandedTurnKeys: new Set<string>(),
}

function presentationOf(rows: readonly ChatRow[], id: string) {
  const found = rows.find((item) => item.type === 'message' && item.message.id === id)
  return found?.type === 'message' ? (found.turnPresentation ?? 'shown') : 'hidden'
}

describe('applyTurnFolds with note changes (Memory)', () => {
  it('keeps a folded turn’s note change in sight and hides the rest of its work', () => {
    const rows: ChatRow[] = [
      row('u1', 'user', [{ type: 'text', content: 'Answer me in Spanish from now on' }]),
      row('a1', 'assistant', [toolCall('s1', SEARCH_NOTES_TOOL_NAME)]),
      row('a2', 'assistant', [toolCall('n1', SAVE_NOTE_TOOL_NAME)]),
      row('a3', 'assistant', [{ type: 'text', content: 'Entendido.' }]),
    ]

    const folded = applyTurnFolds(rows, SETTLED)

    expect(presentationOf(folded, 'a1')).toBe('hidden')
    expect(presentationOf(folded, 'a2')).toBe('notes-only')
    expect(presentationOf(folded, 'a3')).toBe('folded')
  })

  it('shows every part again when the person opens the turn', () => {
    const rows: ChatRow[] = [
      row('u1', 'user', [{ type: 'text', content: 'Remember this' }]),
      row('a1', 'assistant', [toolCall('n1', SAVE_NOTE_TOOL_NAME)]),
      row('a2', 'assistant', [{ type: 'text', content: 'Saved.' }]),
    ]

    const expanded = applyTurnFolds(rows, { ...SETTLED, expandedTurnKeys: new Set(['u1']) })

    expect(presentationOf(expanded, 'a1')).toBe('shown')
    expect(presentationOf(expanded, 'a2')).toBe('shown')
  })
})
