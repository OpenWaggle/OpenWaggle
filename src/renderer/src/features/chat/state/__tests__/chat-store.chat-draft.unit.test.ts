import { SessionId, SupportedModelId } from '@shared/types/brand'
import type { SessionDetail } from '@shared/types/session'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '../chat-store'
import { invalidateDraftMaterialization } from '../draft-session-materialization'

const api = vi.hoisted(() => ({
  createChat: vi.fn<() => Promise<SessionDetail>>(),
  listSessions: vi.fn(async () => []),
  getSessionTree: vi.fn(async () => null),
}))
vi.mock('@/shared/lib/ipc', () => ({ api }))

const chat: SessionDetail = {
  id: SessionId('chat-1'),
  title: 'New session',
  projectPath: null,
  chatFolderPath: '/home/.openwaggle/chats/2026-11-12-split-the-rent-chat0001',
  messages: [],
  createdAt: 1,
  updatedAt: 1,
}

describe('a new Chat in the chat store', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    invalidateDraftMaterialization()
    useChatStore.setState({
      activeSession: null,
      activeSessionId: null,
      draftSession: null,
      sessions: [],
      sessionById: new Map(),
      missingSessionIds: new Set(),
      error: null,
    })
  })

  it('opens an empty Chat draft that asks for no project', () => {
    useChatStore.getState().startDraftChat()

    expect(useChatStore.getState()).toMatchObject({
      activeSessionId: null,
      draftSession: { projectPath: null },
    })
  })

  it('creates the Chat with the model and thinking level the draft shows, then opens it', async () => {
    useChatStore.getState().startDraftChat()
    useChatStore.getState().setDraftSelectedModel(SupportedModelId('openai/gpt-5.4'))
    api.createChat.mockResolvedValue(chat)

    await expect(useChatStore.getState().createChat('Split the rent', 'high')).resolves.toBe(
      chat.id,
    )

    expect(api.createChat).toHaveBeenCalledWith('Split the rent', 'openai/gpt-5.4', 'high')
    expect(useChatStore.getState()).toMatchObject({
      activeSessionId: chat.id,
      activeSession: chat,
      draftSession: null,
    })
  })
})
