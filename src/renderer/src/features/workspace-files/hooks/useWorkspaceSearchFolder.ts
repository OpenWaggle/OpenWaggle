import { chatFolderOf } from '@shared/domain/chat-session'
import { composerProjectPath, useChatStore } from '@/features/chat/state'
import { useActiveWorkingPath } from '@/features/git/hooks'
import { usePreferencesStore } from '@/features/settings/state'

/** Copy for a new Chat's file searches: it has no folder until its first message. */
export const NEW_CHAT_FILES_NOTICE = "This chat's files appear after its first message."

/**
 * The folder Go to file and the content search look in: a Chat's own folder, which has no project
 * (ADR 0076), or the working tree of the open Session's project. `chat` says which, for the words
 * the dialogs use. A draft with no project is a new Chat, with no folder yet, whatever the saved
 * open project still names while the chat route clears it (`composerProjectPath`).
 */
export function useWorkspaceSearchFolder() {
  const workingPath = useActiveWorkingPath()
  const chatFolder = useChatStore((state) => chatFolderOf(state.activeSession))
  const savedProjectPath = usePreferencesStore((state) => state.settings.projectPath)
  const newChat = useChatStore(
    (state) =>
      // With no Session selected there is no catalog summary to read.
      state.activeSessionId === null && composerProjectPath(state, savedProjectPath, null) === null,
  )
  if (chatFolder !== null) return { path: chatFolder, chat: true }
  if (newChat) return { path: null, chat: true }
  return { path: workingPath, chat: false }
}
