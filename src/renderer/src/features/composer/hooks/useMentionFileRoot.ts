import { chatFolderOf } from '@shared/domain/chat-session'
import { useChatStore } from '@/features/chat/state'
import { useComposerProjectPath } from './useComposerProjectPath'

/**
 * The folder the `@` file search looks in: the composer's project, or a Chat's own folder, which
 * the same search reads without a project (ADR 0076). A New chat draft has neither yet. Read from
 * what is open, not the saved open project, which can still name the project the person left.
 */
export function useMentionFileRoot() {
  const projectPath = useComposerProjectPath()
  const activeSession = useChatStore((state) => state.activeSession)
  return projectPath ?? chatFolderOf(activeSession)
}

/** What the composer hint offers: Waggle needs a project, `@` needs a folder to search. */
export function useComposerHintOffers() {
  const projectPath = useComposerProjectPath()
  const fileRoot = useMentionFileRoot()
  return { waggle: projectPath !== null, files: fileRoot !== null }
}
