import type { AgentSendPayload } from '@shared/types/agent'
import { SessionId } from '@shared/types/brand'
import { describe, expect, it, vi } from 'vitest'

const {
  flushDraftAuthorizationModeMock,
  selectPreparationMock,
  validatePreparationMock,
  snapshotDraftWorktreePlanMock,
} = vi.hoisted(() => ({
  flushDraftAuthorizationModeMock: vi.fn(async () => {}),
  selectPreparationMock: vi.fn(async () => {}),
  validatePreparationMock: vi.fn(
    async (_projectPath: string, profileId: string | undefined) => profileId ?? 'default',
  ),
  snapshotDraftWorktreePlanMock: vi.fn(() => ({
    projectPath: '/repo',
    plan: { workspaceKind: 'worktree' as const, baseRef: 'main' },
  })),
}))

vi.mock('@/features/project-actions', () => ({
  selectDraftWorkspacePreparation: selectPreparationMock,
  validateDraftWorkspacePreparation: validatePreparationMock,
}))

vi.mock('@/features/chat/state/draft-authorization-mode-store', () => ({
  flushDraftAuthorizationModeToSession: flushDraftAuthorizationModeMock,
}))

vi.mock('@/features/git', () => ({
  snapshotDraftWorktreePlan: snapshotDraftWorktreePlanMock,
}))

vi.mock('@/shared/lib/ipc', () => ({
  api: { sendMessage: vi.fn(), sendWaggleMessage: vi.fn() },
}))

const { createSendHandlers } = await import('../useSendMessage')
const PAYLOAD: AgentSendPayload = { text: 'fix login flow', attachments: [] }

describe('first send parallel preparation', () => {
  it('flushes draft authorization mode and preparation profile in parallel before delivering', async () => {
    let releaseAuth: () => void = () => {}
    flushDraftAuthorizationModeMock.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        releaseAuth = resolve
      }),
    )
    const createSession = vi.fn(async () => SessionId('session-parallel'))
    const sendMessageToSession = vi.fn(async () => {})
    const handlers = createSendHandlers({
      activeSessionId: null,
      projectPath: '/repo',
      createSession,
      sendMessage: vi.fn(async () => {}),
      sendMessageToSession,
      startWaggleCollaboration: vi.fn(),
      sendWaggleMessage: vi.fn(async () => {}),
    })

    const sending = handlers.handleSend(PAYLOAD)
    await vi.waitFor(() => {
      expect(flushDraftAuthorizationModeMock).toHaveBeenCalledWith(
        '/repo',
        SessionId('session-parallel'),
      )
      expect(selectPreparationMock).toHaveBeenCalledWith(
        '/repo',
        SessionId('session-parallel'),
        'default',
      )
    })
    expect(sendMessageToSession).not.toHaveBeenCalled()
    releaseAuth()
    await sending
    expect(sendMessageToSession).toHaveBeenCalledOnce()
  })
})
