import type { UIMessage } from '@shared/types/chat-ui'
import type { SessionMovedFromChat } from '@shared/types/session-moved-from-chat'
import { BEFORE_FIRST_MESSAGE } from './agent-loop-card-placement'
import type { ChatRow } from './types-chat-row'

export type MovedToProject = Pick<SessionMovedFromChat, 'projectPath' | 'afterNodeCreatedOrder'>

/**
 * The message the "Moved to <project>" divider follows (ADR 0076): the last one stored before the
 * move, or {@link BEFORE_FIRST_MESSAGE} for a Chat moved before its first message was stored. A
 * message the app has not stored yet has no order and came after the move. Null when the move is
 * before the loaded window of the transcript, which then starts after it.
 */
export function movedToProjectDividerIndex(messages: readonly UIMessage[], moved: MovedToProject) {
  const after = moved.afterNodeCreatedOrder
  if (after === undefined) return BEFORE_FIRST_MESSAGE
  let index: number | null = null
  for (const [position, message] of messages.entries()) {
    const order = message.metadata?.sessionNodeCreatedOrder
    if (order !== undefined && order <= after) index = position
  }
  return index
}

export function movedToProjectRow(sessionId: string | null, moved: MovedToProject) {
  const row: ChatRow = {
    type: 'moved-to-project',
    id: `moved-to-project:${sessionId ?? 'none'}`,
    projectPath: moved.projectPath,
  }
  return row
}
