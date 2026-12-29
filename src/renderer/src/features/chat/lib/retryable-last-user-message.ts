import type { UIMessage } from '@shared/types/chat-ui'

/**
 * The text the error banner's Retry sends again: the last user message's text. A Hive wake row
 * and a Change request watch's row hold the Host's message, not a request the user made, so a
 * failed wake offers no Retry. Sent again as the person's own words, a watch's message would also
 * start a Run that does not know it quotes strangers (ADR 0101).
 */
export function retryableLastUserMessage(messages: readonly UIMessage[]) {
  let lastUserMessage: UIMessage | undefined
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]
    if (message?.role === 'user') {
      lastUserMessage = message
      break
    }
  }
  if (!lastUserMessage) {
    return null
  }
  if (
    lastUserMessage.metadata?.hiveWake ||
    lastUserMessage.metadata?.changeRequestWatch ||
    lastUserMessage.metadata?.visualizationCheck
  ) {
    return null
  }

  const textParts: string[] = []
  for (const part of lastUserMessage.parts) {
    if (part.type === 'text') textParts.push(part.content)
  }
  const content = textParts.join('\n')

  return content || null
}
