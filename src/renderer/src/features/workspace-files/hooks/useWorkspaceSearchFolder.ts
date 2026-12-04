import { chatFolderOf } from '@shared/domain/chat-session'
import { useChatStore } from '@/features/chat/state'
import { useActiveWorkingPath } from '@/features/git/hooks'

/**
 * The folder Go to file and the content search look in: a Chat's own folder, which has no project
 * (ADR 0075), or the working tree of the open Session's project. `chat` says which, for the words
 * the dialogs use.
 */
export function useWorkspaceSearchFolder() {
  const workingPath = useActiveWorkingPath()
  const chatFolder = useChatStore((state) => chatFolderOf(state.activeSession))
  if (chatFolder !== null) return { path: chatFolder, chat: true }
  return { path: workingPath, chat: false }
}
