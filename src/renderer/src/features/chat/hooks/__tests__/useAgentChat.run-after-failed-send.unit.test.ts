// @vitest-environment jsdom

import { SessionId, SupportedModelId } from '@shared/types/brand'
import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import {
  apiMock,
  createSession,
  emitAgentEvent,
  emitRunCompleted,
  installUseAgentChatTestLifecycle,
  SEND_PAYLOAD,
  useAgentChat,
} from './useAgentChat.test-utils'

const SESSION_ID = SessionId('session-1')
const MODEL = SupportedModelId('openrouter/anthropic/claude-haiku-4.5')
const SETUP_ERROR =
  'Workspace setup needs you to check it before it runs. Open Workspace setup in Project Actions or Session Summary and choose "Check the setup" or "Continue anyway".'

describe('a Run after a send that failed', () => {
  installUseAgentChatTestLifecycle()

  /*
   * QA round 17: a first send stopped on a worktree setup that needed review, and "Work locally"
   * on its launch card sent the message again, from outside this hook. The reply came, but the
   * Session kept "Thinking" and Stop until it was opened again, while the Host ran nothing. The
   * failed send's error stayed as the terminal error, so that Run's completion took it for its own
   * failure, which was already on screen, and left the status at "streaming".
   */
  it('settles to ready when a Run another sender started completes', async () => {
    const { result } = renderHook(() => useAgentChat(SESSION_ID, createSession(), MODEL))
    apiMock.sendMessage.mockRejectedValueOnce(new Error(SETUP_ERROR))

    await act(async () => {
      await result.current.sendMessage(SEND_PAYLOAD).catch(() => undefined)
    })
    expect(result.current.status).toBe('error')

    // The launch card's Work locally sends the message itself, with api.sendMessage.
    await act(async () => {
      emitAgentEvent({
        sessionId: SESSION_ID,
        event: { type: 'agent_start', runId: 'run-local', model: MODEL, timestamp: 1 },
      })
    })
    expect(result.current.isLoading).toBe(true)

    await act(async () => {
      emitAgentEvent({
        sessionId: SESSION_ID,
        event: { type: 'agent_end', runId: 'run-local', reason: 'stop', timestamp: 2 },
      })
      emitRunCompleted({ sessionId: SESSION_ID, runId: 'run-local', terminalStatus: 'completed' })
    })

    expect(result.current.status).toBe('ready')
    expect(result.current.isLoading).toBe(false)
    expect(result.current.error).toBeUndefined()
  })
})
