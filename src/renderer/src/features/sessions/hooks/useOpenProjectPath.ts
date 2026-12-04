import { composerProjectPath, useChatStore } from '@/features/chat/state'
import { useProject } from './useProject'

/**
 * The project open on screen: none in a Chat, nor in a New chat draft while the saved open project
 * still names the project the person left (ADR 0076); see `composerProjectPath`. Keys the terminal,
 * browser preview and Right panel owner, so they all name the Session or draft the route shows.
 */
export function useOpenProjectPath() {
  const { projectPath } = useProject()
  return useChatStore((state) => composerProjectPath(state, projectPath))
}
