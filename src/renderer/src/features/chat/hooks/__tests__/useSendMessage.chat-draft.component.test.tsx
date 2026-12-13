import type { AgentSendPayload, PreparedAttachment } from '@shared/types/agent'
import { SessionId, SupportedModelId } from '@shared/types/brand'
import type { WaggleConfig } from '@shared/types/waggle'
import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/shared/lib/ipc'
import { useChatStore } from '../../state/chat-store'

vi.mock('@/features/project-actions', () => ({
  selectDraftWorkspacePreparation: vi.fn(async () => {}),
  validateDraftWorkspacePreparation: vi.fn(async () => null),
}))
vi.mock('@/features/chat/state/draft-authorization-mode-store', () => ({
  flushDraftAuthorizationModeToSession: vi.fn(async () => {}),
}))
vi.mock('@/features/git', () => ({ snapshotDraftWorktreePlan: vi.fn(() => null) }))
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    requestDesktopNotificationPermission: vi.fn(async () => {}),
    sendMessage: vi.fn(async () => ({ outcome: 'delivered' as const })),
    sendWaggleMessage: vi.fn(async () => ({ outcome: 'delivered' as const })),
  }),
}))

const { useSendMessage } = await import('../useSendMessage')

type SendOptions = Parameters<typeof useSendMessage>[0]

/**
 * New chat clears the saved open project in the background (ADR 0076). Until that write lands,
 * or when it fails, the preference still names the project the person was in before.
 */
const PREVIOUS_PROJECT = '/repo/previous'
const MODEL = SupportedModelId('openai/gpt-5.5')
const PAYLOAD: AgentSendPayload = { text: 'Plan a weekend in Lisbon', attachments: [] }
const WAGGLE: WaggleConfig = {
  mode: 'sequential',
  agents: [
    { label: 'Planner', model: MODEL, roleDescription: 'Plans', color: 'blue' },
    { label: 'Reviewer', model: MODEL, roleDescription: 'Reviews', color: 'amber' },
  ],
  stop: { primary: 'consensus', maxTurnsSafety: 2 },
}

const initialChat = useChatStore.getState()

afterEach(() => {
  useChatStore.setState(initialChat, true)
})

function renderFirstSend(openProjectPath: string | null) {
  const createChat = vi.fn<NonNullable<SendOptions['createChat']>>(async () =>
    SessionId('new-chat'),
  )
  const createSession = vi.fn<SendOptions['createSession']>(async () => SessionId('new-session'))
  const { result } = renderHook(() =>
    useSendMessage({
      activeSessionId: null,
      model: MODEL,
      openProjectPath,
      createChat,
      createSession,
      sendMessage: vi.fn(async () => {}),
      sendWaggleMessage: vi.fn(async () => {}),
    }),
  )
  return { handlers: () => result.current, createChat, createSession }
}

describe("a draft's first message", () => {
  it('creates a Chat from a New chat draft while the saved project still names the previous one', async () => {
    useChatStore.setState({ draftSession: { projectPath: null } })
    const send = renderFirstSend(PREVIOUS_PROJECT)

    await act(() => send.handlers().handleSend(PAYLOAD))

    expect(send.createChat).toHaveBeenCalledOnce()
    expect(send.createChat.mock.calls[0]?.[0]).toBe('Plan a weekend in Lisbon')
    expect(send.createSession).not.toHaveBeenCalled()
  })

  // A first message of attachments alone has no text; the Host refused it before any Chat existed.
  it('creates a Chat from a New chat draft whose first message is attachments alone, and delivers them', async () => {
    useChatStore.setState({ draftSession: { projectPath: null } })
    const send = renderFirstSend(null)
    const lease: PreparedAttachment = {
      id: 'attachment-lease',
      kind: 'file',
      origin: 'user-file',
      name: 'lease.pdf',
      path: '/Users/me/Downloads/lease.pdf',
      mimeType: 'application/octet-stream',
      sizeBytes: 11,
      extractedText: '',
    }
    const payload: AgentSendPayload = { text: '', attachments: [lease] }

    await act(() => send.handlers().handleSend(payload))

    expect(send.createChat.mock.calls[0]?.[0]).toBe('')
    expect(api.sendMessage).toHaveBeenCalledWith(SessionId('new-chat'), payload, MODEL)
  })

  it('refuses Waggle in a New chat draft instead of starting it in the previous project', async () => {
    useChatStore.setState({ draftSession: { projectPath: null } })
    const send = renderFirstSend(PREVIOUS_PROJECT)

    await expect(send.handlers().handleSendWaggle(PAYLOAD, WAGGLE)).rejects.toThrow(
      'Waggle needs a project. Choose one to start Waggle.',
    )
    expect(send.createSession).not.toHaveBeenCalled()
  })

  it('creates a project Session from a project draft while the saved project is still empty', async () => {
    useChatStore.setState({ draftSession: { projectPath: '/repo/next' } })
    const send = renderFirstSend(null)

    await act(() => send.handlers().handleSend(PAYLOAD))

    expect(send.createSession.mock.calls[0]?.[0]).toBe('/repo/next')
    expect(send.createChat).not.toHaveBeenCalled()
  })

  // The draft composer keys its worktree plan and preparation choice on the saved project.
  it('starts a project draft in the saved project, where its composer keeps its choices', async () => {
    useChatStore.setState({ draftSession: { projectPath: '/repo/next' } })
    const send = renderFirstSend(PREVIOUS_PROJECT)

    await act(() => send.handlers().handleSend(PAYLOAD))

    expect(send.createSession.mock.calls[0]?.[0]).toBe(PREVIOUS_PROJECT)
  })

  it('starts in the saved project when no draft is open', async () => {
    const send = renderFirstSend(PREVIOUS_PROJECT)

    await act(() => send.handlers().handleSend(PAYLOAD))

    expect(send.createSession.mock.calls[0]?.[0]).toBe(PREVIOUS_PROJECT)
    expect(send.createChat).not.toHaveBeenCalled()
  })
})
