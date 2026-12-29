import { act, renderHook } from '@testing-library/react'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { useUIStore } from '@/shell/ui-store'
import { COLD_IMPORT_TIMEOUT_MS } from '@/test-utils/cold-import'
import {
  getWorkspaceLifecycleMocks,
  loadUseWorkspaceLifecycle,
  resetWorkspaceLifecycleMocks,
} from './useWorkspaceLifecycle.test-harness'
import { runWorkspaceHotkey } from './workspace-hotkeys.test-harness'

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
    useUIStore.setState({ ...useUIStore.getInitialState() })
  })

  it.each([null, '/repo'])(
    'opens the New session project picker modal from Mod+N, with the saved project %s',
    (savedProjectPath) => {
      lifecycleMocks.projectPath = savedProjectPath
      lifecycleMocks.chatFolderPath = CHAT_FOLDER
      renderHook(() => useWorkspaceLifecycle())

      act(() => runWorkspaceHotkey('Mod+N'))

      expect(useUIStore.getState().newSessionModalOpen).toBe(true)
    },
  )
})
