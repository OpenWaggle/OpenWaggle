import { SessionId } from '@shared/types/brand'
import type { SessionDetail } from '@shared/types/session'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { usePreferencesStore } from '@/features/settings/state'
import { useComposerHintOffers, useMentionFileRoot } from '../useMentionFileRoot'

const initialChat = useChatStore.getState()
const initialPreferences = usePreferencesStore.getState()

afterEach(() => {
  useChatStore.setState(initialChat, true)
  usePreferencesStore.setState(initialPreferences, true)
})

function openProject(projectPath: string | null) {
  usePreferencesStore.setState({ settings: { ...DEFAULT_SETTINGS, projectPath }, isLoaded: true })
}

const CHAT: SessionDetail = {
  id: SessionId('chat-1'),
  title: 'Split the rent',
  projectPath: null,
  chatFolderPath: '/home/me/.openwaggle/chats/2026-11-12-split-the-rent-chat0001',
  messages: [],
  createdAt: 1,
  updatedAt: 1,
}

/*
 * The chat route clears the saved open project for a Chat in the background and only logs a failed
 * write, so it can still name the project the person left: what is open decides.
 */
describe('Where the composer looks for @ files', () => {
  it.each([null, '/repo/previous'])(
    'is the Chat folder in a Chat, with the saved project %s (ADR 0076)',
    (savedProjectPath) => {
      openProject(savedProjectPath)
      useChatStore.setState({ activeSessionId: CHAT.id, activeSession: CHAT })

      expect(renderHook(() => useMentionFileRoot()).result.current).toBe(CHAT.chatFolderPath)
      expect(renderHook(() => useComposerHintOffers()).result.current).toEqual({
        waggle: false,
        files: true,
      })
    },
  )

  it('is nowhere in a New chat draft, which has no folder yet, while the saved project lags', () => {
    openProject('/repo/previous')
    useChatStore.setState({
      activeSessionId: null,
      activeSession: null,
      draftSession: { projectPath: null },
    })

    expect(renderHook(() => useMentionFileRoot()).result.current).toBeNull()
    expect(renderHook(() => useComposerHintOffers()).result.current).toEqual({
      waggle: false,
      files: false,
    })
  })

  it('is the open project otherwise', () => {
    openProject('/repo/openwaggle')

    expect(renderHook(() => useMentionFileRoot()).result.current).toBe('/repo/openwaggle')
  })
})
