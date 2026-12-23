import type { AgentEndEvent } from '@earendil-works/pi-coding-agent'
import {
  WAGGLE_AGREE_TOOL_NAME,
  WAGGLE_CHANGE_TOOL_NAMES,
  type WaggleAgreementState,
  type WaggleConsensusCheckResult,
} from '@openwaggle/waggle-core'

export type PiAssistantMessage = Extract<
  AgentEndEvent['messages'][number],
  { readonly role: 'assistant' }
>
export type PiToolResultMessage = Extract<
  AgentEndEvent['messages'][number],
  { readonly role: 'toolResult' }
>

export function isAssistantMessage(
  message: AgentEndEvent['messages'][number],
): message is PiAssistantMessage {
  return message.role === 'assistant'
}

export function isToolResultMessage(
  message: AgentEndEvent['messages'][number],
): message is PiToolResultMessage {
  return message.role === 'toolResult'
}

export function agreementCall(messages: readonly AgentEndEvent['messages'][number][]) {
  const failedCallIds = new Set(
    messages
      .filter(isToolResultMessage)
      .flatMap((message) => (message.isError ? [message.toolCallId] : [])),
  )
  let calledAgree = false
  let agreeReason: string | undefined
  for (const message of messages) {
    if (!isAssistantMessage(message)) continue
    for (const part of message.content) {
      if (part.type !== 'toolCall' || part.name !== WAGGLE_AGREE_TOOL_NAME) continue
      if (failedCallIds.has(part.id)) continue
      calledAgree = true
      const reason: unknown = part.arguments.reason
      // The latest call's reason wins.
      agreeReason = typeof reason === 'string' && reason.trim() ? reason.trim() : undefined
    }
  }
  return { calledAgree, agreeReason }
}

export function madeProjectChanges(assistantMessages: readonly PiAssistantMessage[]) {
  return assistantMessages.some((message) =>
    message.content.some(
      (part) =>
        part.type === 'toolCall' && WAGGLE_CHANGE_TOOL_NAMES.some((name) => name === part.name),
    ),
  )
}

export function toolAgreementResult(state: WaggleAgreementState) {
  const reasons = state.reasons.flatMap((reason) => (reason ? [reason] : []))
  const result: WaggleConsensusCheckResult = {
    reached: true,
    confidence: 1,
    reason:
      reasons.length > 0
        ? `Both agents called ${WAGGLE_AGREE_TOOL_NAME} (${reasons.join('; ')})`
        : `Both agents called ${WAGGLE_AGREE_TOOL_NAME}`,
    signals: [
      {
        type: 'explicit-agreement',
        confidence: 1,
        reason: `Both agents called ${WAGGLE_AGREE_TOOL_NAME}`,
      },
    ],
  }
  return result
}
