import { SessionId } from '@shared/types/brand'
import type { SessionDetail } from '@shared/types/session'
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { COLD_IMPORT_TIMEOUT_MS } from '@/test-utils/cold-import'
import {
  getWorkspaceLifecycleMocks,
  loadUseWorkspaceLifecycle,
  resetWorkspaceLifecycleMocks,
  runWorkspaceHotkey,
} from './useWorkspaceLifecycle.test-harness'

const lifecycleMocks = getWorkspaceLifecycleMocks()
const CHAT: SessionDetail = {
  id: SessionId('session-1'),
  title: 'Split the rent',
  projectPath: null,
  chatFolderPath: '/home/me/.openwaggle/chats/2026-12-04-split-the-rent-chat0001',
  messages: [],
  createdAt: 1,
  updatedAt: 1,
}
const initialChat = useChatStore.getState()

describe('useWorkspaceLifecycle New session shortcut', () => {
  let useWorkspaceLifecycle: Awaited<
    ReturnType<typeof loadUseWorkspaceLifecycle>
  >['useWorkspaceLifecycle']

  // The hook's module graph is large and cold the first time: import it once, under a deadline.
  beforeAll(async () => {
    ;({ useWorkspaceLifecycle } = await loadUseWorkspaceLifecycle())
  }, COLD_IMPORT_TIMEOUT_MS)

  beforeEach(() => {
    resetWorkspaceLifecycleMocks()
  })

  afterEach(() => {
    useChatStore.setState(initialChat, true)
  })

  // Decided in #577: while a Chat is open no project is open, so New session starts a Chat too,
  // also while the saved project still names the project the person left (`composerProjectPath`).
  it.each([null, '/repo'])(
    'starts a New chat draft from Mod+N while a Chat is open, with the saved project %s',
    (savedProjectPath) => {
      lifecycleMocks.projectPath = savedProjectPath
      lifecycleMocks.chatFolderPath = CHAT.chatFolderPath ?? null
      // The shortcut reads the chat store when it fires; the harness's hooks read the mocks above.
      useChatStore.setState({ activeSessionId: CHAT.id, activeSession: CHAT, draftSession: null })
      renderHook(() => useWorkspaceLifecycle())

      act(() => runWorkspaceHotkey('Mod+N'))

      expect(lifecycleMocks.startDraftSession).toHaveBeenCalledWith(null)
      expect(lifecycleMocks.navigate).toHaveBeenCalledWith({ to: '/' })
    },
  )
})
