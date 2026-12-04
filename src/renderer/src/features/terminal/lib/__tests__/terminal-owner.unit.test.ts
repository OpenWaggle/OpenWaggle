import { SessionId } from '@shared/types/brand'
import { describe, expect, it } from 'vitest'
import { terminalOwnerContext } from '../terminal-owner'

const CHAT_FOLDER = '/home/me/.openwaggle/chats/2026-11-12-split-the-rent-chat0001'

describe('Where a new terminal starts', () => {
  it('is the Chat folder in a Chat, with no project open (ADR 0076)', () => {
    const chat = {
      id: SessionId('chat-1'),
      projectPath: null,
      chatFolderPath: CHAT_FOLDER,
    }

    expect(terminalOwnerContext(chat, null)).toEqual({
      ownerKey: 'chat-1',
      defaultCwd: CHAT_FOLDER,
      defaultProvenance: 'chat-folder',
    })
  })

  it('is the opened checkout in a project Session', () => {
    const session = {
      id: SessionId('session-1'),
      projectPath: '/repo',
      environmentMode: 'local' as const,
    }

    expect(terminalOwnerContext(session, '/repo')).toEqual({
      ownerKey: 'session-1',
      defaultCwd: '/repo',
      defaultProvenance: 'opened-checkout',
    })
  })
})
