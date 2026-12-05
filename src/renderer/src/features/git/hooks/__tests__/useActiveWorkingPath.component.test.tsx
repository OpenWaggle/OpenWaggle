import { SessionId } from '@shared/types/brand'
import type { SessionDetail } from '@shared/types/session'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { usePreferencesStore } from '@/features/settings/state'
import { useActiveWorkingPath, useRepositoryPath } from '../useActiveWorkingPath'

const CHAT: SessionDetail = {
  id: SessionId('chat-1'),
  title: 'Split the rent',
  projectPath: null,
  chatFolderPath: '/home/me/.openwaggle/chats/2026-12-04-split-the-rent-chat0001',
  messages: [],
  createdAt: 1,
  updatedAt: 1,
}

function renderPaths() {
  return renderHook(() => ({ working: useActiveWorkingPath(), repository: useRepositoryPath() }))
    .result.current
}

beforeEach(() => {
  // The saved project still names the project the person left: the chat route's write lagged.
  usePreferencesStore.setState({ settings: { ...DEFAULT_SETTINGS, projectPath: '/repo' } })
})

afterEach(() => {
  useChatStore.setState(useChatStore.getInitialState(), true)
  usePreferencesStore.setState(usePreferencesStore.getInitialState(), true)
})

describe('useActiveWorkingPath and useRepositoryPath', () => {
  // Git status, the palette's panels and extension panel shortcuts read these (ADR 0076).
  it.each([
    ['an open Chat', { activeSessionId: CHAT.id, activeSession: CHAT, draftSession: null }],
    [
      'a New chat draft',
      { activeSessionId: null, activeSession: null, draftSession: { projectPath: null } },
    ],
  ])('name no repository in %s while the saved project lags', (_name, open) => {
    useChatStore.setState(open)

    expect(renderPaths()).toEqual({ working: null, repository: null })
  })

  it('name the saved project in a project draft', () => {
    useChatStore.setState({ draftSession: { projectPath: '/repo' } })

    expect(renderPaths()).toEqual({ working: '/repo', repository: '/repo' })
  })
})
