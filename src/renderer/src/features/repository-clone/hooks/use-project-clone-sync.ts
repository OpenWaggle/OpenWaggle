import { RepositoryPath, WorkingPath } from '@shared/types/brand'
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
 * Hydrates active background clones on window start/reconnect and listens for Host
 * `repository-clone-progress` events. When a clone completes, refreshes Settings and Git state,
 * and promotes an open cloning draft onto the registered project path so the composer unlocks.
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
      const { progress } = envelope.payload
      const incoming = progress.snapshot
      if (incoming === undefined) return
      const previous = useProjectCloneStore
        .getState()
        .clones.find((item) => item.cloneId === incoming.cloneId)
      useProjectCloneStore.getState().applyProgress(progress)

      const justFinished =
        incoming.phase === 'done' &&
        incoming.projectPath !== null &&
        (previous === undefined || isBackgroundCloneRunning(previous.phase))
      if (!justFinished || incoming.projectPath === null) return

      const finishedPath = incoming.projectPath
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
            (normalizePath(draftPath) === normalizePath(incoming.destinationPath) ||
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
          logger.warn('Failed to refresh settings after clone completed', {
            error: String(error),
          })
        })

      const git = useGitStore.getState()
      void Promise.all([
        git.refreshStatus(WorkingPath(finishedPath)),
        git.refreshBranches(RepositoryPath(finishedPath)),
      ]).catch(() => undefined)
    })
    // A resync means events were missed, and the Host forgets a finished clone after a while: read
    // its list again, and pick up a project a dropped clone registered.
    const unsubscribeResync = api.onSessionHostResyncRequired(() => {
      void useProjectCloneStore
        .getState()
        .reconcile()
        .then((dropped) => {
          if (dropped.length > 0) return usePreferencesStore.getState().loadSettings()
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
