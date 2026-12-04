import { act, renderHook } from '@testing-library/react'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { COLD_IMPORT_TIMEOUT_MS } from '@/test-utils/cold-import'
import {
  getWorkspaceLifecycleMocks,
  loadUseWorkspaceLifecycle,
  resetWorkspaceLifecycleMocks,
  runWorkspaceHotkey,
} from './useWorkspaceLifecycle.test-harness'

const lifecycleMocks = getWorkspaceLifecycleMocks()
const CHAT_FOLDER = '/home/me/.openwaggle/chats/2026-12-04-split-the-rent-chat0001'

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

  // Decided in #577: while a Chat is open no project is open, so New session starts a Chat too.
  it('starts a New chat draft from Mod+N while a Chat is open', () => {
    lifecycleMocks.projectPath = null
    lifecycleMocks.chatFolderPath = CHAT_FOLDER
    renderHook(() => useWorkspaceLifecycle())

    act(() => runWorkspaceHotkey('Mod+N'))

    expect(lifecycleMocks.startDraftSession).toHaveBeenCalledWith(null)
    expect(lifecycleMocks.navigate).toHaveBeenCalledWith({ to: '/' })
  })
})
