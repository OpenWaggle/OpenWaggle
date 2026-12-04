import { isChatSession } from '@shared/domain/chat-session'
import type { ChatState } from './chat-store-types'

/**
 * The project the composer's message and its attachments belong to, or null for a Chat (ADR
 * 0075). What is open decides: an open Session's own project (none for a Chat), else the draft's
 * (none for a New chat draft). The saved open project decides only when neither says, with nothing
 * open or a Session with no project that is not a Chat. That preference trails what is open: the
 * chat route clears it for a Chat in the background and only logs a failed write, so a New chat
 * draft that read it sent its first message and its files to the project the person had left.
 */
export function composerProjectPath(
  state: Pick<ChatState, 'activeSession' | 'draftSession'>,
  openProjectPath: string | null,
) {
  const session = state.activeSession
  if (session !== null) {
    return isChatSession(session) ? null : (session.projectPath ?? openProjectPath)
  }
  if (state.draftSession !== null) return state.draftSession.projectPath
  return openProjectPath
}
