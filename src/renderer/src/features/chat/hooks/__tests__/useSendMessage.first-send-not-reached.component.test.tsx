import {
  SESSION_HOST_SEND_NOT_SENT_MESSAGE,
  SESSION_HOST_SEND_UNANSWERED_MESSAGE,
} from '@shared/domain/session-host-unreachable'
import type { AgentSendPayload } from '@shared/types/agent'
import { SessionId, SupportedModelId } from '@shared/types/brand'
import type { SessionDetail } from '@shared/types/session'
import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { FirstSendFailed } from '../../lib/message-delivery'
import { useBackgroundRunStore } from '../../state/background-run-store'
import { useChatStore } from '../../state/chat-store'

const SESSION_ID = SessionId('created-worktree-session')
const MODEL = SupportedModelId('openai/gpt-5.4')
const PAYLOAD: AgentSendPayload = { text: 'first message', attachments: [] }
const NOT_SENT = `Error invoking remote method 'agent:send-message': GuiSessionMessageNotSentError: ${SESSION_HOST_SEND_NOT_SENT_MESSAGE}`
const UNANSWERED = `Error invoking remote method 'agent:send-message': GuiSessionMessageUnansweredError: ${SESSION_HOST_SEND_UNANSWERED_MESSAGE}`

/** The new worktree Session as the Host keeps it: nothing was sent, so it has no messages. */
const createdSession: SessionDetail = {
  id: SESSION_ID,
  title: 'Created',
  projectPath: '/repo',
  messages: [],
  createdAt: 1,
  updatedAt: 1,
  executionModel: MODEL,
  workspaceKind: 'worktree',
}

const { sendMessageMock, getSessionDetailMock } = vi.hoisted(() => ({
  sendMessageMock: vi.fn(),
  getSessionDetailMock: vi.fn(),
}))

vi.mock('@/features/project-actions', () => ({
  selectDraftWorkspacePreparation: vi.fn(async () => {}),
  validateDraftWorkspacePreparation: vi.fn(async () => null),
}))

vi.mock('@/features/chat/state/draft-authorization-mode-store', () => ({
  flushDraftAuthorizationModeToSession: vi.fn(async () => {}),
}))

vi.mock('@/features/git', () => ({ snapshotDraftWorktreePlan: vi.fn(() => null) }))

vi.mock('@/shared/lib/ipc', () => ({
  api: {
    sendMessage: sendMessageMock,
    sendWaggleMessage: vi.fn(),
    getSessionDetail: getSessionDetailMock,
  },
}))

const { useSendMessage } = await import('../useSendMessage')

/*
 * A first message the window never sent (no Session Host answered within its wait) is back in the
 * composer. Its recovery record stayed: the next reconcile of the empty worktree Session (a Run's
 * end, or a restart) turned it into an interrupted launch row offering Retry, which would send the
 * message the composer already holds a second time.
 */
describe("a new Session's first send that never reached the Session Host", () => {
  // An unanswered first send goes back to the composer too; one the Host took starts a Run.
  it.each([
    ['not sent', NOT_SENT],
    ['not answered', UNANSWERED],
  ])('leaves nothing to retry once the Session is reconciled (%s)', async (_case, failed) => {
    sendMessageMock.mockRejectedValueOnce(new Error(failed))
    getSessionDetailMock.mockResolvedValue(createdSession)
    useChatStore.setState({ sessionById: new Map([[SESSION_ID, createdSession]]) })
    const { result } = renderHook(() =>
      useSendMessage({
        activeSessionId: null,
        model: MODEL,
        openProjectPath: '/repo',
        createSession: vi.fn(async () => SESSION_ID),
        sendMessage: vi.fn(async () => {}),
        sendWaggleMessage: vi.fn(async () => {}),
      }),
    )
    let failure: unknown
    await act(async () => {
      await result.current.handleSend(PAYLOAD).catch((error: unknown) => {
        failure = error
      })
    })
    expect(failure).toBeInstanceOf(FirstSendFailed)

    await act(async () => {
      await useBackgroundRunStore.getState().reconcileTerminalRun(SESSION_ID)
    })

    expect(useBackgroundRunStore.getState().getWorktreeLaunch(SESSION_ID)).toBeNull()
    expect(useBackgroundRunStore.getState().firstSendRecoveryBySessionId.has(SESSION_ID)).toBe(
      false,
    )
  })
})
