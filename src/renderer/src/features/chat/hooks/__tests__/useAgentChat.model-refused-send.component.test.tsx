import { SessionId } from '@shared/types/brand'
import type { UIMessage } from '@shared/types/chat-ui'
import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { useProviderStore } from '@/features/providers/state'
import { MessageNotDelivered } from '../../lib/message-delivery'
import { useOptimisticUserMessageStore } from '../../state/optimistic-user-message-store'
import {
  SIGN_IN_SENTENCE,
  SIGNED_OUT_MODEL,
  signAnthropicOut,
} from './signed-out-model.test-fixtures'
import {
  apiMock,
  createSessionWithMessages,
  firstSendRecoveryCalls,
  installUseAgentChatTestLifecycle,
  SEND_PAYLOAD,
  useAgentChat,
} from './useAgentChat.test-utils'

const SESSION_ID = SessionId('session-1')

function visibleUserTexts(messages: readonly UIMessage[]) {
  return messages
    .filter((message) => message.role === 'user')
    .flatMap((message) =>
      message.parts.flatMap((part) => (part.type === 'text' ? [part.content] : [])),
    )
}

/*
 * QA round 22 (D22-3): a Session whose model's provider is signed out. The window refused the send
 * before asking the Host, by setting the Session's error and returning. Every caller read that as
 * a send that went: the composer had cleared its draft and never got it back, and the reason was
 * an unclassified error, "Something went wrong" with the sentence under its details.
 */
describe('useAgentChat send on a model whose provider is signed out', () => {
  installUseAgentChatTestLifecycle()

  beforeEach(() => {
    signAnthropicOut()
    return () => useProviderStore.setState(useProviderStore.getInitialState())
  })

  it('refuses a first message with the sentence, and sends nothing', async () => {
    const session = createSessionWithMessages(1, [])
    const { result } = renderHook(() => useAgentChat(SESSION_ID, session, SIGNED_OUT_MODEL))

    let outcome: unknown = 'sent'
    await act(async () => {
      await result.current.sendMessage(SEND_PAYLOAD).catch((error: unknown) => {
        outcome = error
      })
    })

    expect(outcome).toBeInstanceOf(MessageNotDelivered)
    expect(outcome).toMatchObject({ outcome: 'refused', message: SIGN_IN_SENTENCE })
    expect(apiMock.sendMessage).not.toHaveBeenCalled()
    // The caller says why: no error of the Session's, which showed as "Something went wrong".
    expect(result.current.error).toBeUndefined()
    expect(result.current.status).toBe('ready')
    expect(visibleUserTexts(result.current.messages)).toEqual([])
    expect(useOptimisticUserMessageStore.getState().messagesBySessionId.get(SESSION_ID)).toBe(
      undefined,
    )
    // No launch to recover: a later Retry would send what is back in the composer.
    expect(firstSendRecoveryCalls).toEqual([])
  })

  it('refuses a Session that has no model the same way', async () => {
    const session = createSessionWithMessages(1, [])
    const { result } = renderHook(() => useAgentChat(SESSION_ID, session, undefined))

    let outcome: unknown = 'sent'
    await act(async () => {
      await result.current.sendMessage(SEND_PAYLOAD).catch((error: unknown) => {
        outcome = error
      })
    })

    expect(outcome).toMatchObject({ outcome: 'refused', message: 'Select a model before sending.' })
    expect(apiMock.sendMessage).not.toHaveBeenCalled()
    expect(result.current.error).toBeUndefined()
  })

  it('sends once the provider is connected again', async () => {
    const session = createSessionWithMessages(1, [])
    const { result } = renderHook(() => useAgentChat(SESSION_ID, session, SIGNED_OUT_MODEL))
    await act(async () => {
      await result.current.sendMessage(SEND_PAYLOAD).catch(() => undefined)
    })
    useProviderStore.setState(useProviderStore.getInitialState())

    await act(async () => {
      void result.current.sendMessage(SEND_PAYLOAD).catch(() => undefined)
      await Promise.resolve()
    })

    expect(apiMock.sendMessage).toHaveBeenCalledExactlyOnceWith(
      SESSION_ID,
      SEND_PAYLOAD,
      SIGNED_OUT_MODEL,
    )
    expect(visibleUserTexts(result.current.messages)).toEqual([SEND_PAYLOAD.text])
  })
})
