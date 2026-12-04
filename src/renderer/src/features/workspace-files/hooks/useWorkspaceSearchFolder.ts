import { chatFolderOf } from '@shared/domain/chat-session'
import { useChatStore } from '@/features/chat/state'
import { useActiveWorkingPath } from '@/features/git/hooks'
import { usePreferencesStore } from '@/features/settings/state'

/** Copy for a new Chat's file searches: it has no folder until its first message. */
export const NEW_CHAT_FILES_NOTICE = "This chat's files appear after its first message."

/**
 * The folder Go to file and the content search look in: a Chat's own folder, which has no project
 * (ADR 0076), or the working tree of the open Session's project. `chat` says which, for the words
 * the dialogs use. A draft with no project is a new Chat, with no folder yet.
 */
export function useWorkspaceSearchFolder() {
  const workingPath = useActiveWorkingPath()
  const chatFolder = useChatStore((state) => chatFolderOf(state.activeSession))
  const draft = useChatStore((state) => state.activeSessionId === null)
  const projectPath = usePreferencesStore((state) => state.settings.projectPath)
  if (chatFolder !== null) return { path: chatFolder, chat: true }
  if (draft && !projectPath) return { path: null, chat: true }
  return { path: workingPath, chat: false }
}
