import { isChatSession } from '@shared/domain/chat-session'
import type { SessionSummary } from '@shared/types/session'
import { useChatStore } from './chat-store'
import type { ChatState } from './chat-store-types'
import { useSelectedSessionSummary } from './selected-session-summary'

/** What is known of the selected Session: its detail, or its catalog summary while that loads. */
type KnownSession = Pick<SessionSummary, 'projectPath' | 'chatFolderPath'>

/**
 * The project the composer's message and its attachments belong to, or null for a Chat (ADR
 * 0076). What is open decides whether it is a Chat: a selected Session is one by `isChatSession`,
 * a draft by having no project. The saved open project never makes that call: the chat route clears
 * it for a Chat in the background and only logs a failed write, so a New chat draft that read it
 * sent its first message and its files to the project the person had left.
 *
 * A selected Session whose detail is still loading is known by its catalog summary
 * (`selectedSummary`), as `resolveSessionProjectPath` does. With neither, on a cold start before
 * the catalog loads, nothing says it is a Chat and it keeps the saved project: the header, git
 * status and New session read this, and a project Session would lose its project for a moment.
 *
 * A project draft still starts in the saved project when there is one: the draft composer keys its
 * worktree plan, branch row and preparation choice on it, and a Session made elsewhere would lose
 * them (memory: project-actions). Its own project stands in while the saved one is still empty.
 */
export function composerProjectPath(
  state: Pick<ChatState, 'activeSessionId' | 'activeSession' | 'draftSession'>,
  openProjectPath: string | null,
  selectedSummary: KnownSession | null,
) {
  const session = state.activeSession ?? (state.activeSessionId === null ? null : selectedSummary)
  if (session !== null) {
    return isChatSession(session) ? null : (session.projectPath ?? openProjectPath)
  }
  if (state.activeSessionId !== null) return openProjectPath
  const draft = state.draftSession
  if (draft === null) return openProjectPath
  return draft.projectPath === null ? null : (openProjectPath ?? draft.projectPath)
}

/** `composerProjectPath` of what is open now, given the saved open project. */
export function useComposerProjectPathFrom(openProjectPath: string | null) {
  const selectedSummary = useSelectedSessionSummary()
  return useChatStore((state) => composerProjectPath(state, openProjectPath, selectedSummary))
}
