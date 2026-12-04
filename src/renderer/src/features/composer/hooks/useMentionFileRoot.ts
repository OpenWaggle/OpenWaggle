import { chatFolderOf } from '@shared/domain/chat-session'
import { useChatStore } from '@/features/chat/state'
import { useProject } from '@/features/sessions/hooks'

/**
 * The folder the `@` file search looks in: the open project, or a Chat's own folder, which the
 * same search reads without a project (ADR 0075).
 */
export function useMentionFileRoot() {
  const { projectPath } = useProject()
  const activeSession = useChatStore((state) => state.activeSession)
  return projectPath ?? chatFolderOf(activeSession)
}

/** What the composer hint offers: Waggle needs a project, `@` needs a folder to search. */
export function useComposerHintOffers() {
  const { projectPath } = useProject()
  const fileRoot = useMentionFileRoot()
  return { waggle: projectPath !== null, files: fileRoot !== null }
}
