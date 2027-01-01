import { RepositoryPath, WorkingPath } from '@shared/types/brand'
import type { BackgroundRepositoryCloneSnapshot } from '@shared/types/repository-clone'
import { useEffect } from 'react'
import { useChatStore } from '@/features/chat/state'
import { useGitStore } from '@/features/git/state'
import { usePreferencesStore } from '@/features/settings/state'
import { api } from '@/shared/lib/ipc'
import { createRendererLogger } from '@/shared/lib/logger'
import { isBackgroundCloneRunning, useProjectCloneStore } from '../state/project-clone-store'

const logger = createRendererLogger('project-clone-sync')

function normalizePath(value: string) {
  return value.trim().replace(/[/\\]+$/u, '')
}

/**
 * A clone finished: refreshes Settings and Git state, and promotes an open cloning draft onto the
 * registered project path so the composer unlocks.
 */
function handleCloneFinished(clone: BackgroundRepositoryCloneSnapshot, finishedPath: string) {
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
 * Hydrates active background clones on window start/reconnect and listens for Host
 * `repository-clone-progress` events. When a clone completes, refreshes Settings and Git state,
 * and promotes an open cloning draft onto the registered project path so the composer unlocks.
 * After a resync the Host's list is read again, and a clone it lists as done that this window held
 * as running finishes the same way.
 */
export function useProjectCloneSync() {
  useEffect(() => {
    const store = useProjectCloneStore.getState()
    void store.hydrate().catch((error: unknown) => {
      logger.warn('Failed to hydrate active repository clones', { error: String(error) })
    })
    if (!('onSessionHostEvent' in api)) return undefined
    const unsubscribeEvents = api.onSessionHostEvent((envelope) => {
      if (envelope.payload.kind !== 'repository-clone-progress') return
      const incoming = envelope.payload.progress.snapshot
      if (incoming === undefined) return
      const previous = useProjectCloneStore
        .getState()
        .clones.find((item) => item.cloneId === incoming.cloneId)
      useProjectCloneStore.getState().applyProgress(envelope.payload.progress)

      const justFinished =
        incoming.phase === 'done' &&
        incoming.projectPath !== null &&
        (previous === undefined || isBackgroundCloneRunning(previous.phase))
      if (justFinished && incoming.projectPath !== null) {
        handleCloneFinished(incoming, incoming.projectPath)
      }
    })
    // A resync means events were missed, and the Host forgets a finished clone after a while: read
    // its list again, finish the clones it now lists as done, and pick up a project a dropped
    // clone registered.
    const unsubscribeResync = api.onSessionHostResyncRequired(() => {
      void useProjectCloneStore
        .getState()
        .reconcile()
        .then(({ dropped, finished }) => {
          for (const clone of finished) {
            if (clone.projectPath !== null) handleCloneFinished(clone, clone.projectPath)
          }
          if (dropped.length > 0 && finished.length === 0) {
            return usePreferencesStore.getState().loadSettings()
          }
          return undefined
        })
        .catch((error: unknown) => {
          logger.warn('Failed to reconcile repository clones', { error: String(error) })
        })
    })
    return () => {
      unsubscribeEvents()
      unsubscribeResync()
    }
  }, [])
}
