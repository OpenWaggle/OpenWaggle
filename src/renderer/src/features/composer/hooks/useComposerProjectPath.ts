import { composerProjectPath, useChatStore } from '@/features/chat/state'
import { useProject } from '@/features/sessions/hooks'

/**
 * The project the composer's message and its attachments belong to, null in a Chat or a New chat
 * draft (ADR 0075). Read from what is open, not the saved open project; see `composerProjectPath`.
 */
export function useComposerProjectPath() {
  const { projectPath: openProjectPath } = useProject()
  return useChatStore((state) => composerProjectPath(state, openProjectPath))
}
