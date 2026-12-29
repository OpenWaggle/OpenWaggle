import type { AgentSendPayload } from '@shared/types/agent'
import type { SessionId } from '@shared/types/brand'
import { useEffect } from 'react'
import { refusalSummary, sendRefusalOf } from '../lib/message-delivery'
import { registerVisualizationFollowUpDispatcher } from '../state/inline-visualization-state'
import type { AgentChatStatus } from './useAgentChat.types'

export async function deliverVisualizationFollowUp(input: {
  readonly isIdle: boolean
  readonly payload: AgentSendPayload
  readonly send: (payload: AgentSendPayload) => Promise<void>
  readonly enqueue: (payload: AgentSendPayload) => Promise<void>
  readonly showToast: (message: string) => void
}) {
  try {
    await (input.isIdle ? input.send(input.payload) : input.enqueue(input.payload))
    return true
  } catch (error) {
    // A refusal says why, as a starter prompt's or a Retry's does; the visualization is still told
    // only that the follow-up did not go.
    const refusal = sendRefusalOf(error)
    if (refusal) input.showToast(refusalSummary(refusal, 'Follow-up not sent'))
    return false
  }
}

export function useVisualizationFollowUpDispatcher(input: {
  readonly sessionId: SessionId | null
  readonly status: AgentChatStatus
  readonly send: (payload: AgentSendPayload) => Promise<void>
  readonly enqueue: (payload: AgentSendPayload) => Promise<void>
  readonly showToast: (message: string) => void
}) {
  useEffect(() => {
    if (!input.sessionId) return
    const sessionId = input.sessionId
    return registerVisualizationFollowUpDispatcher(sessionId, (payload) =>
      deliverVisualizationFollowUp({
        isIdle: input.status === 'ready' || input.status === 'error',
        payload,
        send: input.send,
        enqueue: input.enqueue,
        showToast: input.showToast,
      }),
    )
  }, [input.enqueue, input.send, input.sessionId, input.showToast, input.status])
}
