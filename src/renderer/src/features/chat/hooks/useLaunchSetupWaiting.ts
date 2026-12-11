import { useWorkspacePreparation } from '@/features/project-actions'
import { useChatStore } from '../state'

/**
 * Whether the Session's Workspace setup is waiting for the person to check it, read from the
 * setup's own state. A first send it holds back stopped there, and nothing failed: its card says
 * so in place of "Worktree setup failed".
 */
export function useLaunchSetupWaiting(sessionId: string) {
  const projectPath = useChatStore((state) =>
    state.activeSession && String(state.activeSession.id) === sessionId
      ? state.activeSession.projectPath
      : null,
  )
  const preparation = useWorkspacePreparation(projectPath ? { projectPath, sessionId } : null)
  return preparation.data?.setup.status === 'review-required'
}
