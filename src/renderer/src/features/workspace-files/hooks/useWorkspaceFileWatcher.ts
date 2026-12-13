import { useEffect, useEffectEvent } from 'react'
import { ipcErrorMessage } from '@/shared/lib/ipc-error-message'
import { useUIStore } from '@/shell/ui-store'
import { retainWorkspaceFileWatch } from '../lib/workspace-file-watch-registry'

export function useWorkspaceFileWatcher(
  projectPath: string | null,
  refreshAllWatchedQueries: () => Promise<void>,
) {
  const showToast = useUIStore((state) => state.showToast)
  const refreshFromEvent = useEffectEvent(refreshAllWatchedQueries)
  const reportError = useEffectEvent((error: unknown) => {
    showToast(ipcErrorMessage(error), 'error')
  })

  useEffect(() => {
    if (!projectPath) return
    let active = true
    const watch = retainWorkspaceFileWatch(projectPath, () => void refreshFromEvent())
    watch.ready.catch((error: unknown) => {
      if (active) reportError(error)
    })
    return () => {
      active = false
      watch.release()
    }
  }, [projectPath])
}
