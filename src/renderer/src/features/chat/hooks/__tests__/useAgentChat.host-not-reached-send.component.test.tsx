import {
  SESSION_HOST_SEND_NOT_SENT_MESSAGE,
  SESSION_HOST_SEND_UNANSWERED_MESSAGE,
} from '@shared/domain/session-host-unreachable'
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
/** What main's `GuiSessionMessageUnansweredError` reads as in the window. */
const UNANSWERED = `Error invoking remote method 'agent:send-message': GuiSessionMessageUnansweredError: ${SESSION_HOST_SEND_UNANSWERED_MESSAGE}`
const OTHER_FAILURE =
  "Error invoking remote method 'agent:send-message': Error: Session Control returned the wrong contract."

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

  /*
   * Review of the unanswered card (P3): it said the message was back in the composer while its row
   * stayed, so sending it again showed it twice. The transcript shows only what the Host confirms.
   */
  it.each([
    ['was not sent', NOT_SENT],
    ['may not have been sent', UNANSWERED],
  ])('drops the message from the transcript and says it %s', async (_label, message) => {
    const { result, failure, optimisticTexts } = await sendFailingWith(message)

    expect(failure).toBeInstanceOf(Error)
    expect(userTexts(result.current.messages)).not.toContain(SEND_PAYLOAD.text)
    expect(optimisticTexts).not.toContain(SEND_PAYLOAD.text)
    expect(result.current.status).toBe('error')
    expect(result.current.error?.message).toBe(message)
  })

  it('keeps the message of a send that failed some other way', async () => {
    const { result } = await sendFailingWith(OTHER_FAILURE)

    expect(userTexts(result.current.messages)).toContain(SEND_PAYLOAD.text)
    expect(result.current.status).toBe('error')
  })

  // Kept, the record let a restart or a later Run's end offer Retry for a message the composer holds.
  it('forgets the recovery of a first message that was never sent', async () => {
    await sendFailingWith(NOT_SENT, createSessionWithMessages(1, []))

    expect(firstSendRecoveryCalls.at(-1)).toEqual([SESSION_ID, null])
  })
})
