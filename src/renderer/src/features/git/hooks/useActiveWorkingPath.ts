import { RepositoryPath } from '@shared/types/brand'
import { resolveSessionWorkingDir } from '@shared/utils/worktree'
import { composerProjectPath, useChatStore } from '@/features/chat/state'
import { usePreferencesStore } from '@/features/settings/state'

/**
 * The saved open project, or none in a Chat or a New chat draft, which have no repository (ADR
 * 0076): the chat route clears the saved project for a Chat in the background, so it can still
 * name the project the person left (`composerProjectPath`).
 */
function useSavedProjectOutsideChats() {
  const projectPath = usePreferencesStore((s) => s.settings.projectPath)
  const chatOpen = useChatStore((state) => composerProjectPath(state, projectPath) === null)
  return chatOpen ? null : projectPath
}

/**
 * The working tree the active session's git status and mutations target.
 *
 * Delegates to the shared `resolveSessionWorkingDir` rather than re-deriving the
 * rule. A second resolver is what caused the defect this fixes: the diff section
 * resolved the session's worktree while the git store refreshed the project path,
 * so the two halves of the UI reported on different trees.
 *
 * Repository-level data (branch list, worktree list, remotes) must use
 * `useRepositoryPath` instead: a linked worktree shares `refs/` with the primary
 * checkout, so that data is per-repository, not per session.
 */
export function useActiveWorkingPath() {
  const projectPath = useSavedProjectOutsideChats()
  const environmentMode = useChatStore((s) => s.activeSession?.environmentMode)
  const worktreePath = useChatStore((s) => s.activeSession?.worktreePath ?? null)

  return resolveSessionWorkingDir(
    { ...(environmentMode === undefined ? {} : { environmentMode }), worktreePath },
    projectPath,
  )
}

/** The repository a session belongs to. Keys branch lists, worktree lists and remotes. */
export function useRepositoryPath() {
  const projectPath = useSavedProjectOutsideChats()
  return projectPath === null ? null : RepositoryPath(projectPath)
}
