import { describe, expect, it } from 'vitest'
import { chatFolderName } from '../chat-folder-name'

const SESSION_ID = '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d'
// A local date: the folder is named for the day the person sent the message.
const DECEMBER_4 = new Date(2026, 11, 4, 0, 30)

describe('chatFolderName', () => {
  it.each([
    [
      'the date, the first words and a short id',
      'Gift ideas for my dad. He likes cycling and cooking. Under €60.',
      '2026-12-04-gift-ideas-for-my-dad-he-1a2b3c4d',
    ],
    [
      'accents folded to ASCII',
      '¿Qué regalo le compro?',
      '2026-12-04-que-regalo-le-compro-1a2b3c4d',
    ],
    [
      'apostrophes kept inside a word',
      "Don't overwrite my notes",
      '2026-12-04-dont-overwrite-my-notes-1a2b3c4d',
    ],
    ['a message with no Latin letters', '你好，世界', '2026-12-04-chat-1a2b3c4d'],
    ['an empty message', '   ', '2026-12-04-chat-1a2b3c4d'],
  ])('names a folder from %s', (_case, firstMessage, expected) => {
    expect(chatFolderName({ createdAt: DECEMBER_4, firstMessage, sessionId: SESSION_ID })).toBe(
      expected,
    )
  })

  it('cuts a long first word so the name stays short', () => {
    const name = chatFolderName({
      createdAt: DECEMBER_4,
      firstMessage: 'a'.repeat(200),
      sessionId: SESSION_ID,
    })

    expect(name).toBe(`2026-12-04-${'a'.repeat(40)}-1a2b3c4d`)
  })
})
