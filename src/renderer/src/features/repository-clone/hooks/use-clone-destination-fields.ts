import { useState } from 'react'
import { usePreferencesStore } from '@/features/settings/state'
import { api } from '@/shared/lib/ipc'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { defaultCloneParentDirectory } from '../model/clone-destination'

/** The parent folder and folder name fields: the default parent, Choose…, and a name the user edited. */
export function useCloneDestinationFields(busy: boolean, onChange: (error: string | null) => void) {
  const settings = usePreferencesStore((state) => state.settings)
  const [parentDirectory, setParentDirectory] = useState(() =>
    defaultCloneParentDirectory(settings),
  )
  const [folderName, setFolderName] = useState('')
  const [folderEdited, setFolderEdited] = useState(false)

  function updateParentDirectory(value: string) {
    setParentDirectory(value)
    onChange(null)
  }

  function updateFolderName(value: string) {
    setFolderName(value)
    setFolderEdited(value.trim().length > 0)
    onChange(null)
  }

  /** A repository was picked: name the folder after it unless the user chose a name. */
  function suggestFolderName(name: string) {
    if (!folderEdited) setFolderName(name)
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
    suggestFolderName,
    chooseParentDirectory,
  }
}
