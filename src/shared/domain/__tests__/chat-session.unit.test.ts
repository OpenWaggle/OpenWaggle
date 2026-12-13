import { describe, expect, it } from 'vitest'
import { isChatSession } from '../chat-session'

describe('isChatSession', () => {
  it('is a Chat when the Session works in a Chat folder', () => {
    expect(isChatSession({ projectPath: null, chatFolderPath: '/home/.openwaggle/chats/a' })).toBe(
      true,
    )
  })

  it('is not a Chat for a Session in a project, or one with no project and no Chat folder', () => {
    expect(isChatSession({ projectPath: '/repo/app' })).toBe(false)
    expect(isChatSession({ projectPath: null })).toBe(false)
  })
})
