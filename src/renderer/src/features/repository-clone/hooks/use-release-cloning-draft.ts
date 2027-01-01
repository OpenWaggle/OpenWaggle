import type { BackgroundRepositoryCloneSnapshot } from '@shared/types/repository-clone'
import { useEffect } from 'react'
import { useChatStore } from '@/features/chat/state'
import { usePreferencesStore } from '@/features/settings/state'
import { normalizePath, useProjectCloneStore } from '../state/project-clone-store'

/**
 * Points an open draft that waits on a clone's destination back at the project the person had
 * open. The draft moves there when a clone starts, but a clone that failed or was cancelled
 * registers no project: left alone, the destination shows as a phantom project in the sidebar with
 * a Draft under it, and the composer names a project the header does not.
 */
export function releaseCloningDraft(destinationPath: string) {
  const chat = useChatStore.getState()
  const draftPath = chat.draftSession?.projectPath
  if (chat.activeSessionId !== null || draftPath === null || draftPath === undefined) return
  if (normalizePath(draftPath) !== normalizePath(destinationPath)) return
  chat.startDraftSession(usePreferencesStore.getState().settings.projectPath)
}

function isEnded(clone: BackgroundRepositoryCloneSnapshot) {
  return clone.phase === 'failed' || clone.phase === 'cancelled'
}

/** Releases the draft of each clone that failed or was cancelled, as soon as it ends. */
export function useReleaseEndedCloneDrafts() {
  const clones = useProjectCloneStore((state) => state.clones)
  useEffect(() => {
    for (const clone of clones) {
      if (isEnded(clone)) releaseCloningDraft(clone.destinationPath)
    }
  }, [clones])
}
