import { useEffect } from 'react'
import { api } from '@/shared/lib/ipc'
import { createRendererLogger } from '@/shared/lib/logger'
import { isBackgroundCloneRunning, useProjectCloneStore } from '../state/project-clone-store'

const logger = createRendererLogger('project-clone-sync')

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
        const path = incoming.projectPath
        void import('./clone-lifecycle')
          .then((lifecycle) => lifecycle.finishClone(incoming, path))
          .catch((error: unknown) => {
            logger.warn('Failed to finish repository clone', { error: String(error) })
          })
      }
    })
    // A resync means events were missed, and the Host forgets a finished clone after a while: read
    // its list again, finish the clones it now lists as done, and pick up a project a dropped
    // clone registered.
    const unsubscribeResync = api.onSessionHostResyncRequired(() => {
      void useProjectCloneStore
        .getState()
        .reconcile()
        .then(async ({ dropped, finished }) => {
          if (dropped.length === 0 && finished.length === 0) return
          const lifecycle = await import('./clone-lifecycle')
          for (const clone of finished) {
            if (clone.projectPath !== null) lifecycle.finishClone(clone, clone.projectPath)
          }
          await lifecycle.settleDroppedClones(dropped)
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
