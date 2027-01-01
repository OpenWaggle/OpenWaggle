import { useState } from 'react'
import { usePreferencesStore } from '@/features/settings/state'
import { api } from '@/shared/lib/ipc'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { defaultCloneParentDirectory } from '../model/clone-destination'

/**
 * The parent folder and folder name fields: the default parent, Choose…, and the name the user
 * typed. The name a picked repository or URL suggests is the source's, never stored here, so it
 * follows the source when the tab changes.
 */
export function useCloneDestinationFields(busy: boolean, onChange: (error: string | null) => void) {
  const settings = usePreferencesStore((state) => state.settings)
  const [parentDirectory, setParentDirectory] = useState(() =>
    defaultCloneParentDirectory(settings),
  )
  const [folderName, setFolderName] = useState('')

  function updateParentDirectory(value: string) {
    setParentDirectory(value)
    onChange(null)
  }

  function updateFolderName(value: string) {
    setFolderName(value)
    onChange(null)
  }

  async function chooseParentDirectory() {
    if (busy) return
    try {
      const selected = await api.selectProjectFolder()
      if (selected !== null) updateParentDirectory(selected)
    } catch (cause) {
      onChange(ipcFailureMessage(cause, 'Could not open the folder picker.'))
    }
  }

  return {
    parentDirectory,
    folderName,
    updateParentDirectory,
    updateFolderName,
    chooseParentDirectory,
  }
}
