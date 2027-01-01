import type {
  BackgroundCloneTarget,
  StartBackgroundCloneResult,
} from '@shared/types/repository-clone'
import { useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import { useChatStore } from '@/features/chat/state'
import { usePreferencesStore } from '@/features/settings/state'
import { api } from '@/shared/lib/ipc'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { useUIStore } from '@/shell/ui-store'
import { useProjectCloneStore } from '../state/project-clone-store'

function isStartCloneResult(value: unknown): value is StartBackgroundCloneResult {
  return (
    typeof value === 'object' && value !== null && 'ok' in value && typeof value.ok === 'boolean'
  )
}

/** Opens a finished clone as the project and a fresh draft Session, as "Open project" does. */
function openProject(projectPath: string) {
  const preferences = usePreferencesStore.getState()
  return preferences
    .loadSettings()
    .then(() => preferences.setProjectPath(projectPath))
    .then(() => useChatStore.getState().startDraftSession(projectPath))
}

/**
 * Starts the background clone and hands the person to a draft Session on the destination, whose
 * composer waits for the clone. A folder the Host adopted as it was is a project at once.
 */
export function useCloneSubmit(input: {
  readonly onClose: () => void
  readonly onError: (message: string | null) => void
}) {
  const { onClose, onError } = input
  const navigate = useNavigate()
  const showToast = useUIStore((state) => state.showToast)
  const [submitting, setSubmitting] = useState(false)

  async function startClone(fields: {
    readonly target: BackgroundCloneTarget
    readonly parentDirectory: string
    readonly folderName: string
  }) {
    setSubmitting(true)
    onError(null)
    try {
      const raw = await api.repositoryClone({ action: 'start-clone', ...fields })
      if (!isStartCloneResult(raw)) {
        onError('OpenWaggle received an unexpected response while starting the clone.')
        return
      }
      if (!raw.ok) {
        onError(raw.message)
        return
      }
      const { snapshot } = raw
      useProjectCloneStore.getState().upsertSnapshot(snapshot)
      if (raw.adopted === true && snapshot.projectPath !== null) {
        await openProject(snapshot.projectPath)
        showToast(`Added ${snapshot.displayName} as a project.`, 'success')
      } else {
        useChatStore.getState().startDraftSession(snapshot.destinationPath)
      }
      onClose()
      void navigate({ to: '/' })
    } catch (cause) {
      onError(ipcFailureMessage(cause, 'Could not start cloning this repository.'))
    } finally {
      setSubmitting(false)
    }
  }

  async function openExistingProject(projectPath: string) {
    try {
      await openProject(projectPath)
      onClose()
      void navigate({ to: '/' })
    } catch (cause) {
      onError(ipcFailureMessage(cause, 'Could not open the existing project.'))
    }
  }

  return { submitting, startClone, openExistingProject }
}
