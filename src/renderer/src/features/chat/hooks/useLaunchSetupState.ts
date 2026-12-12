import { useWorkspacePreparation } from '@/features/project-actions'
import { launchSetupState } from '../lib/worktree-launch-setup'
import { useChatStore } from '../state'

/**
 * Where the Session's Workspace setup stands, read from the setup's own state (`launchSetupState`).
 * A first send it held back stopped there, and nothing failed: its card says where the setup
 * stands in place of "Worktree setup failed", as the person checks it, skips it or runs it.
 */
export function useLaunchSetupState(sessionId: string) {
  const projectPath = useChatStore((state) =>
    state.activeSession && String(state.activeSession.id) === sessionId
      ? state.activeSession.projectPath
      : null,
  )
  const preparation = useWorkspacePreparation(projectPath ? { projectPath, sessionId } : null)
  return launchSetupState(preparation.data)
}
