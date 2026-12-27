import { SessionId } from '@shared/types/brand'
import { describe, expect, it } from 'vitest'
import { visibleSectionSessionIds } from '../visible-section'

const row = (id: string) => ({ id: SessionId(id) })

const SECTIONS = {
  pinnedRows: [{ session: row('pinned-1') }, { session: row('pinned-2') }],
  sessionGroups: {
    chats: [row('chat-1'), row('chat-2')],
    projects: [
      { sessions: [row('one-1'), row('one-2')] },
      { sessions: [row('two-1'), row('two-2')] },
    ],
  },
}

describe('visibleSectionSessionIds', () => {
  it.each([
    ['pinned-2', ['pinned-1', 'pinned-2']],
    ['chat-1', ['chat-1', 'chat-2']],
    ['two-1', ['two-1', 'two-2']],
    ['a-hidden-worker', []],
  ])('returns only the section that shows %s', (id, expected) => {
    expect(visibleSectionSessionIds(SECTIONS, SessionId(id))).toEqual(expected)
  })
})
