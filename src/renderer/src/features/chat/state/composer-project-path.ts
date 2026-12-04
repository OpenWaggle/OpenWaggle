import { isChatSession } from '@shared/domain/chat-session'
import type { ChatState } from './chat-store-types'

/**
 * The project the composer's message and its attachments belong to, or null for a Chat (ADR
 * 0075). What is open decides whether it is a Chat: an open Session is one by `isChatSession`, a
 * draft by having no project. The saved open project never makes that call: the chat route clears
 * it for a Chat in the background and only logs a failed write, so a New chat draft that read it
 * sent its first message and its files to the project the person had left.
 *
 * A project draft still starts in the saved project when there is one: the draft composer keys its
 * worktree plan, branch row and preparation choice on it, and a Session made elsewhere would lose
 * them (memory: project-actions). Its own project stands in while the saved one is still empty.
 */
export function composerProjectPath(
  state: Pick<ChatState, 'activeSession' | 'draftSession'>,
  openProjectPath: string | null,
) {
  const session = state.activeSession
  if (session !== null) {
    return isChatSession(session) ? null : (session.projectPath ?? openProjectPath)
  }
  const draft = state.draftSession
  if (draft === null) return openProjectPath
  return draft.projectPath === null ? null : (openProjectPath ?? draft.projectPath)
}
