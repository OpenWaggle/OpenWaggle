import { SessionId, SupportedModelId } from '@shared/types/brand'
import type { SessionDetail } from '@shared/types/session'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { useGitStore } from '@/features/git/state'
import { useSessionStore } from '@/features/sessions/state'
import { usePreferencesStore } from '@/features/settings/state'
import { useChatRouteEffects } from '../-chat-route-effects'
import { testRouterStatus as router } from './-chat-route-router-status'

const navigateMock = vi.hoisted(() => vi.fn())
vi.mock('@tanstack/react-router', async () => ({
  useNavigate: () => navigateMock,
  useRouterState: (await import('./-chat-route-router-status')).useTestRouterState,
}))

vi.mock('@/shared/lib/ipc', () => ({
  api: {
    updateSessionTreeUiState: vi.fn().mockResolvedValue(undefined),
    getGitStatus: vi.fn(() => new Promise(() => {})),
    listGitBranches: vi.fn(() => new Promise(() => {})),
  },
}))

const chat: SessionDetail = {
  id: SessionId('chat-1'),
  title: 'Split the rent',
  projectPath: null,
  chatFolderPath: '/home/.openwaggle/chats/2026-11-12-split-the-rent-chat0001',
  messages: [],
  createdAt: 1,
  updatedAt: 2,
}

const setProjectPath = vi.fn().mockResolvedValue(undefined)

describe('useChatRouteEffects in a Chat', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    router.set('idle')
    useChatStore.setState({
      activeSessionId: null,
      activeSession: null,
      draftSession: null,
      missingSessionIds: new Set(),
      sessionById: new Map(),
      setActiveSession: vi.fn(),
    })
    useSessionStore.setState({
      activeWorkspace: null,
      draftBranch: null,
      clearDraftBranchForSession: vi.fn(),
      showSessionWorkspace: vi.fn().mockResolvedValue(undefined),
    })
    usePreferencesStore.setState({
      settings: {
        ...DEFAULT_SETTINGS,
        selectedModel: SupportedModelId('openai/gpt-5.5'),
        projectPath: '/old-project',
      },
      setProjectPath,
    })
    useGitStore.setState({
      refreshStatus: vi.fn().mockResolvedValue(undefined),
      refreshBranches: vi.fn().mockResolvedValue(undefined),
    })
  })

  it('leaves the open project when a routed Chat opens, since a Chat has none (ADR 0076)', async () => {
    useChatStore.setState({ sessionById: new Map([[chat.id, chat]]) })

    renderHook(() =>
      useChatRouteEffects({ branchId: null, diffOpen: false, nodeId: null, sessionId: chat.id }),
    )

    await waitFor(() => expect(setProjectPath).toHaveBeenCalledWith(null))
  })

  it('leaves the open project for a new Chat', async () => {
    useChatStore.setState({ draftSession: { projectPath: null } })

    renderHook(() =>
      useChatRouteEffects({ branchId: null, diffOpen: false, nodeId: null, sessionId: null }),
    )

    await waitFor(() => expect(setProjectPath).toHaveBeenCalledWith(null))
  })
})
