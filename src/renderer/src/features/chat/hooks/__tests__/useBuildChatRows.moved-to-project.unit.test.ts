import type { UIMessage } from '@shared/types/chat-ui'
import { describe, expect, it } from 'vitest'
import { buildChatRows } from './useBuildChatRows.test-utils'

/** The "Moved to <project>" divider of a Chat moved to a project (ADR 0075). */

const PROJECT = '/repo/gosafe'

function message(id: string, role: 'user' | 'assistant', order?: number) {
  return {
    id,
    role,
    parts: [{ type: 'text', content: id }],
    ...(order === undefined ? {} : { metadata: { sessionNodeCreatedOrder: order } }),
  } satisfies UIMessage
}

function rowsOf(
  messages: readonly UIMessage[],
  movedFromChat?: { readonly projectPath: string; readonly afterNodeCreatedOrder?: number },
) {
  return buildChatRows({
    messages: [...messages],
    isLoading: false,
    error: undefined,
    lastUserMessage: null,
    dismissedError: null,
    sessionId: 'session-moved',
    waggleMetadataLookup: {},
    phase: { current: null, completed: [], totalElapsedMs: 0 },
    ...(movedFromChat ? { movedFromChat } : {}),
  }).map((row) =>
    row.type === 'message'
      ? row.message.id
      : row.type === 'moved-to-project'
        ? `moved:${row.projectPath}`
        : row.type,
  )
}

const BEFORE = [message('ask', 'user', 1), message('answer', 'assistant', 2)]
const AFTER = [message('fix it', 'user', 3), message('fixed', 'assistant', 4)]

describe('buildChatRows for a Chat moved to a project', () => {
  it('shows the divider between the messages from before the move and those after it', () => {
    expect(
      rowsOf([...BEFORE, ...AFTER], { projectPath: PROJECT, afterNodeCreatedOrder: 2 }),
    ).toEqual(['ask', 'answer', `moved:${PROJECT}`, 'fix it', 'fixed'])
  })

  it('shows it last until the next message, which the app has not stored yet', () => {
    const sending = message('fix it', 'user')
    expect(rowsOf([...BEFORE], { projectPath: PROJECT, afterNodeCreatedOrder: 2 })).toEqual([
      'ask',
      'answer',
      `moved:${PROJECT}`,
    ])
    expect(
      rowsOf([...BEFORE, sending], { projectPath: PROJECT, afterNodeCreatedOrder: 2 }),
    ).toEqual(['ask', 'answer', `moved:${PROJECT}`, 'fix it'])
  })

  it('shows it first for a Chat moved before its first message was stored', () => {
    expect(rowsOf(AFTER, { projectPath: PROJECT })).toEqual([`moved:${PROJECT}`, 'fix it', 'fixed'])
  })

  it('leaves it out of a window that starts after the move, and out of any other Session', () => {
    expect(rowsOf(AFTER, { projectPath: PROJECT, afterNodeCreatedOrder: 2 })).toEqual([
      'fix it',
      'fixed',
    ])
    expect(rowsOf([...BEFORE, ...AFTER])).toEqual(['ask', 'answer', 'fix it', 'fixed'])
  })
})
