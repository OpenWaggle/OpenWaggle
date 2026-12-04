import { SessionId } from '@shared/types/brand'
import type { SessionDetail } from '@shared/types/session'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { usePreferencesStore } from '@/features/settings/state'
import { useMentionFileRoot } from '../useMentionFileRoot'

const initialChat = useChatStore.getState()
const initialPreferences = usePreferencesStore.getState()

afterEach(() => {
  useChatStore.setState(initialChat, true)
  usePreferencesStore.setState(initialPreferences, true)
})

function openProject(projectPath: string | null) {
  usePreferencesStore.setState({ settings: { ...DEFAULT_SETTINGS, projectPath }, isLoaded: true })
}

describe('Where the composer looks for @ files', () => {
  it('is the Chat folder in a Chat (ADR 0075)', () => {
    const chat: SessionDetail = {
      id: SessionId('chat-1'),
      title: 'Split the rent',
      projectPath: null,
      chatFolderPath: '/home/me/.openwaggle/chats/2026-11-12-split-the-rent-chat0001',
      messages: [],
      createdAt: 1,
      updatedAt: 1,
    }
    openProject(null)
    useChatStore.setState({ activeSessionId: chat.id, activeSession: chat })

    expect(renderHook(() => useMentionFileRoot()).result.current).toBe(chat.chatFolderPath)
  })

  it('is the open project otherwise', () => {
    openProject('/repo/openwaggle')

    expect(renderHook(() => useMentionFileRoot()).result.current).toBe('/repo/openwaggle')
  })
})
