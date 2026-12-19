import { SESSION_HOST_SEND_NOT_SENT_MESSAGE } from '@shared/domain/session-host-unreachable'
import { SessionId, SupportedModelId } from '@shared/types/brand'
import type { UIMessage } from '@shared/types/chat-ui'
import type { SessionDetail } from '@shared/types/session'
import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { useOptimisticUserMessageStore } from '../../state/optimistic-user-message-store'
import {
  apiMock,
  createSession,
  createSessionWithMessages,
  firstSendRecoveryCalls,
  installUseAgentChatTestLifecycle,
  SEND_PAYLOAD,
  useAgentChat,
} from './useAgentChat.test-utils'

const SESSION_ID = SessionId('session-host-not-reached')
const MODEL = SupportedModelId('openrouter/anthropic/claude-haiku-4.5')
const NOT_SENT = `Error invoking remote method 'agent:send-message': GuiSessionMessageNotSentError: ${SESSION_HOST_SEND_NOT_SENT_MESSAGE}`
const TIMED_OUT =
  "Error invoking remote method 'agent:send-message': LocalSessionClientTimeoutError: Timed out waiting for the Local Session Host."

function userTexts(messages: readonly UIMessage[]) {
  return messages
    .filter((message) => message.role === 'user')
    .flatMap((message) =>
      message.parts.flatMap((part) => (part.type === 'text' ? [part.content] : [])),
    )
}

async function sendFailingWith(message: string, session: SessionDetail = createSession()) {
  apiMock.sendMessage.mockRejectedValueOnce(new Error(message))
  const { result } = renderHook(() => useAgentChat(SESSION_ID, session, MODEL))
  let failure: unknown
  await act(async () => {
    await result.current.sendMessage(SEND_PAYLOAD).catch((error: unknown) => {
      failure = error
    })
  })
  const optimistic = useOptimisticUserMessageStore.getState().messagesBySessionId.get(SESSION_ID)
  return { result, failure, optimisticTexts: userTexts(optimistic ?? []) }
}

/*
 * QA of #663 (Q4): with the Session Host down, a send waited, failed with "could not be reached",
 * and went back to the composer, but its row stayed held at the top of the transcript with its
 * reply space under it. Behind the Browser panel the row was hidden, so the transcript looked
 * empty under the failure card.
 */
describe('useAgentChat send that never reached the Session Host', () => {
  installUseAgentChatTestLifecycle()

  it('drops the message from the transcript and shows why it was not sent', async () => {
    const { result, failure, optimisticTexts } = await sendFailingWith(NOT_SENT)

    expect(failure).toBeInstanceOf(Error)
    expect(userTexts(result.current.messages)).not.toContain(SEND_PAYLOAD.text)
    expect(optimisticTexts).not.toContain(SEND_PAYLOAD.text)
    expect(result.current.status).toBe('error')
    expect(result.current.error?.message).toBe(NOT_SENT)
  })

  it('keeps a message whose send may have reached the Host', async () => {
    const { result } = await sendFailingWith(TIMED_OUT)

    expect(userTexts(result.current.messages)).toContain(SEND_PAYLOAD.text)
    expect(result.current.status).toBe('error')
  })

  // Kept, the record let a restart or a later Run's end offer Retry for a message the composer holds.
  it('forgets the recovery of a first message that was never sent', async () => {
    await sendFailingWith(NOT_SENT, createSessionWithMessages(1, []))

    expect(firstSendRecoveryCalls.at(-1)).toEqual([SESSION_ID, null])
  })
})
