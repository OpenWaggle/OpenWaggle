import { RepositoryPath, WorkingPath } from '@shared/types/brand'
import type { BackgroundRepositoryCloneSnapshot } from '@shared/types/repository-clone'
import { useChatStore } from '@/features/chat/state'
import { useGitStore } from '@/features/git/state'
import { usePreferencesStore } from '@/features/settings/state'
import { createRendererLogger } from '@/shared/lib/logger'
import { normalizePath } from '../state/project-clone-store'
import { releaseCloningDraft } from './use-release-cloning-draft'

/*
 * What the window does when a clone ends in a way its events did not say (#702 story 67). Loaded
 * on first use by `useProjectCloneSync`, so the first-load bundle holds only the event wiring.
 */

const logger = createRendererLogger('project-clone-sync')

/**
 * A clone finished: refreshes Settings and Git state, and promotes an open cloning draft onto the
 * registered project path so the composer unlocks.
 */
export function finishClone(clone: BackgroundRepositoryCloneSnapshot, finishedPath: string) {
  void usePreferencesStore
    .getState()
    .loadSettings()
    .then(() => {
      const chat = useChatStore.getState()
      const draftPath = chat.draftSession?.projectPath
      const viewingCloningDraft =
        chat.activeSessionId === null &&
        draftPath !== null &&
        draftPath !== undefined &&
        (normalizePath(draftPath) === normalizePath(clone.destinationPath) ||
          normalizePath(draftPath) === normalizePath(finishedPath))
      if (viewingCloningDraft) {
        chat.startDraftSession(finishedPath)
        void usePreferencesStore
          .getState()
          .setProjectPath(finishedPath)
          .catch((error: unknown) => {
            logger.warn('Could not activate newly cloned project', { error: String(error) })
          })
      }
    })
    .catch((error: unknown) => {
      logger.warn('Failed to refresh settings after clone completed', { error: String(error) })
    })

  const git = useGitStore.getState()
  void Promise.all([
    git.refreshStatus(WorkingPath(finishedPath)),
    git.refreshBranches(RepositoryPath(finishedPath)),
  ]).catch(() => undefined)
}

/**
 * Clones the Host no longer lists: their `done` event may have been missed, so Settings are read
 * again, and a draft still waiting on a destination that did not become a project is released.
 */
export async function settleDroppedClones(dropped: readonly BackgroundRepositoryCloneSnapshot[]) {
  if (dropped.length === 0) return
  await usePreferencesStore.getState().loadSettings()
  const recent = new Set(usePreferencesStore.getState().settings.recentProjects.map(normalizePath))
  for (const clone of dropped) {
    if (!recent.has(normalizePath(clone.destinationPath))) {
      releaseCloningDraft(clone.destinationPath)
    }
  }
}
